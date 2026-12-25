/**
 * One card's sync. Takes your state, encrypts it and hands it to both ways of getting it to
 * the others: the public web server, and (with the companion mod) the game's own network.
 * Receiving works the same for both, so it doesn't matter which one a message came through.
 */
import { openRoom, playerTag, seal, unseal, type Feed, type Room } from './codec';
import type { Marks } from './progress';
import { SyncRoom, type SyncStatus } from './sync';

export interface Peer {
  id: string;
  /** Their slot in the room (see playerTag). */
  tag: string;
  name: string;
  marks: Marks;
  feed?: Feed;
  /** How new this is: the sender's message counter. */
  n: number;
}

export interface MyState {
  name: string;
  marks: Marks;
  feed?: Feed;
}

export interface HubEvents {
  onPeer: (id: string, peer: Peer | null) => void;
  onStatus: (s: SyncStatus) => void;
  /** Hand your sealed state to the companion mod, if it's there. */
  relay: (room: string, tag: string, data: string) => void;
}

export class Hub {
  /** Set once the room keys are derived. */
  topic = '';
  tag = '';
  private room: Room | null = null;
  private web: SyncRoom | null = null;
  private queue: Promise<unknown>;
  private counter = 0;
  private latest = '';
  private seen: Record<string, number> = {};
  private closed = false;
  private quiet = false;
  private left = false;

  constructor(
    cardId: string,
    private me: string,
    /** Counters of the players already saved here, so an older copy can't replace them. */
    known: Record<string, number | undefined>,
    private events: HubEvents,
    url?: string,
  ) {
    for (const [id, n] of Object.entries(known)) if (n) this.seen[id] = n;
    // Taking a place over: count on from it, even if this device's clock is behind.
    this.counter = known[me] ?? 0;
    this.queue = openRoom(cardId).then(async (room) => {
      this.room = room;
      this.topic = room.topic;
      this.tag = await playerTag(room.topic, me);
      if (this.closed) return;
      this.web = new SyncRoom(room.topic, this.tag, (tag, data) => this.receive(tag, data), events.onStatus, url);
      this.web.setQuiet(this.quiet);
    });
  }

  /** Work is done one at a time, so an older state can never overtake a newer one. */
  private run(job: (room: Room) => Promise<void> | void) {
    this.queue = this.queue.then(() => (this.closed || !this.room ? undefined : job(this.room))).catch(() => {});
    return this.queue;
  }

  private next() {
    return (this.counter = Math.max(Date.now(), this.counter + 1));
  }

  send(state: MyState) {
    return this.run(async (room) => {
      if (this.left) return;
      this.latest = await seal(room, { from: this.me, n: this.next(), ...state });
      this.web?.publish(this.latest);
      this.events.relay(this.topic, this.tag, this.latest);
    });
  }

  /** Give the mod your state again, e.g. after the game restarted. */
  repost() {
    return this.run(() => {
      if (this.latest) this.events.relay(this.topic, this.tag, this.latest);
    });
  }

  receive(tag: string, data: string) {
    return this.run(async (room) => {
      const m = await unseal(room, data);
      if (!m || m.from === this.me) return;
      // Removal notices are counted apart from states: on joining, both arrive in any order.
      const slot = m.remove ? `${m.from} removes ${m.remove}` : m.from;
      if (m.n <= (this.seen[slot] ?? 0)) return;
      this.seen[slot] = m.n;
      if (m.remove) {
        if (m.remove !== this.me) this.events.onPeer(m.remove, null);
      } else if (m.name && m.marks) this.events.onPeer(m.from, { id: m.from, tag, name: m.name, marks: m.marks, feed: m.feed, n: m.n });
    });
  }

  /** Take someone who left off the card, for everyone. */
  remove(id: string, tag: string) {
    return this.run(async (room) => {
      this.web?.notice(tag, await seal(room, { from: this.me, n: this.next(), remove: id }));
    });
  }

  /** Take yourself off the card, because you're carrying on as another player. */
  leave() {
    return this.run(async (room) => {
      this.left = true;
      this.latest = '';
      this.web?.setQuiet(false);
      this.web?.publish(await seal(room, { from: this.me, n: this.next(), remove: this.me }));
    });
  }

  setQuiet(quiet: boolean) {
    this.quiet = quiet;
    this.web?.setQuiet(quiet);
  }

  close() {
    this.closed = true;
    this.web?.close();
  }
}
