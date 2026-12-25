using System.Collections.Generic;
using System.Linq;
using UnityEngine;

namespace RepoFieldGuide.Companion
{
    /// <summary>One monster the local player has met this level.</summary>
    internal sealed class Encounter
    {
        public EnemyParent Parent;
        public string Key;        // localization key, e.g. "ENEMY.BEAMER"
        public string Name;       // enemyName, e.g. "Clown"
        public int Tier;          // 1..3
        public float FirstSeenAt; // seconds since the level started
        public bool OnScreen;     // was on the local player's screen
        public bool SpottedYou;   // its vision triggered on the local player
        public bool Killed;
        public bool Pinged;          // identified through a Ping_It ping with Ping Info
        public Vector3? LastSeenPos; // where it was the last time it was on your screen
        public float LastSeenAt;     // seconds since the level started
    }

    /// <summary>
    /// Tracks what the local player has actually encountered. A monster is only
    /// added once it has been on *your* screen or has spotted *you*.
    /// </summary>
    internal sealed class Tracker
    {
        private readonly Dictionary<int, Encounter> encounters = new Dictionary<int, Encounter>();
        /// <summary>Host only: monster keys each player (by name) has had on screen this level.</summary>
        private readonly Dictionary<string, HashSet<string>> crewSeen = new Dictionary<string, HashSet<string>>();
        private Level lastLevel;
        private int lastLevelsCompleted = -1;
        private float levelStart;
        private float nextScan;

        public IEnumerable<Encounter> Encounters => encounters.Values;
        public float LevelTime => Time.time - levelStart;

        /// <summary>Host only: monsters someone had seen that are dead.</summary>
        private readonly HashSet<string> crewKilled = new HashSet<string>();
        public IEnumerable<string> CrewKilled => crewKilled;

        public IEnumerable<string> SeenBy(string player) => crewSeen.TryGetValue(player, out var set) ? set : Enumerable.Empty<string>();

        public void Tick()
        {
            var run = RunManager.instance;
            if (run == null) return;

            // New level (or new run): forget the previous level's encounters.
            if (run.levelCurrent != lastLevel || run.levelsCompleted != lastLevelsCompleted)
            {
                lastLevel = run.levelCurrent;
                lastLevelsCompleted = run.levelsCompleted;
                encounters.Clear();
                crewSeen.Clear();
                crewKilled.Clear();
                Pings.Clear();
                MapData.ClearMates();
                levelStart = Time.time;
            }

            if (!Plugin.Instance.TrackMonsters.Value || !SemiFunc.RunIsLevel()) return;
            if (Time.time < nextScan) return;
            nextScan = Time.time + 0.2f;

            var director = EnemyDirector.instance;
            if (director == null || director.enemiesSpawned == null) return;

            bool spectating = MapData.Spectating;
            bool host = SemiFunc.IsMasterClientOrSingleplayer();
            foreach (var parent in director.enemiesSpawned)
            {
                if (parent == null) continue;
                var enemy = parent.Enemy;
                if (enemy == null) continue;

                bool onScreen = parent.Spawned && enemy.HasOnScreen && enemy.OnScreen != null && (enemy.OnScreen.OnScreenLocal || (spectating && (enemy.OnScreen.OnScreenAny || SpectatorSees(enemy))));
                if (onScreen)
                {
                    var e0 = Get(parent);
                    e0.OnScreen = true;
                    e0.LastSeenPos = enemy.CenterTransform != null ? enemy.CenterTransform.position : enemy.transform.position;
                    e0.LastSeenAt = LevelTime;
                }

                if (host && parent.Spawned && enemy.HasOnScreen && enemy.OnScreen != null) TrackCrew(parent, enemy.OnScreen);
                if (host && IsDead(enemy) && crewSeen.Values.Any(set => set.Overlaps(CrewKeys(parent)))) crewKilled.UnionWith(CrewKeys(parent));

                if (encounters.TryGetValue(parent.GetInstanceID(), out var e))
                {
                    // Only the host's health number counts down; "dead" is what everyone is told.
                    if (IsDead(enemy)) e.Killed = true;
                    else if (parent.Spawned && e.Killed && enemy.HasHealth && enemy.Health != null) e.Killed = false;
                }
            }
        }

        /// <summary>
        /// Both ways a card can name a monster: the game's key, and its display name, which is
        /// all a modded one is known by in the rules editor.
        /// </summary>
        private static IEnumerable<string> CrewKeys(EnemyParent parent)
        {
            if (parent.enemyNameLocalized != null) yield return parent.enemyNameLocalized.name;
            if (!string.IsNullOrEmpty(parent.enemyName)) yield return parent.enemyName;
        }

        private static bool IsDead(Enemy enemy) => enemy.HasHealth && enemy.Health != null && (enemy.Health.dead || enemy.Health.healthCurrent <= 0);

        /// <summary>The game tells the host what is on each player's screen.</summary>
        private void TrackCrew(EnemyParent parent, EnemyOnScreen onScreen)
        {
            if (GameDirector.instance == null) return;
            foreach (var player in GameDirector.instance.PlayerList)
            {
                if (player == null || player.isDisabled || !(player.isLocal ? onScreen.OnScreenLocal : onScreen.GetOnScreen(player))) continue;
                var name = player.playerName ?? "?";
                if (!crewSeen.TryGetValue(name, out var set)) crewSeen[name] = set = new HashSet<string>();
                set.UnionWith(CrewKeys(parent));
            }
        }

        /// <summary>While dead: is the monster on the spectator camera (whoever you're watching), not behind a wall?</summary>
        private static bool SpectatorSees(Enemy enemy)
        {
            var cam = Camera.main;
            if (cam == null || enemy.OnScreen.points == null) return false;
            foreach (var pt in enemy.OnScreen.points)
            {
                if (pt == null) continue;
                var at = pt.position;
                if (Vector3.Distance(at, cam.transform.position) > 25f) continue;
                var v = cam.WorldToViewportPoint(at);
                if (v.z <= 0 || v.x < 0 || v.x > 1 || v.y < 0 || v.y > 1) continue;
                var dir = cam.transform.position - at;
                if (!Physics.Raycast(at, dir, out var hit, Mathf.Min(dir.magnitude, 12f), enemy.VisionMask) || hit.transform.CompareTag("Player")) return true;
            }
            return false;
        }

        /// <summary>Called from the Ping_It hook when an enemy ping shows its name (Ping Info).</summary>
        public void MarkPinged(EnemyParent parent, Vector3 at)
        {
            if (parent == null || !Plugin.Instance.TrackMonsters.Value) return;
            var e = Get(parent);
            e.Pinged = true;
            e.LastSeenPos = at;
            e.LastSeenAt = LevelTime;
        }

        /// <summary>Called from the EnemyVision.VisionTrigger patch.</summary>
        public void MarkSpotted(EnemyParent parent)
        {
            if (parent == null || !Plugin.Instance.TrackMonsters.Value) return;
            Get(parent).SpottedYou = true;
        }

        private Encounter Get(EnemyParent parent)
        {
            int id = parent.GetInstanceID();
            if (!encounters.TryGetValue(id, out var e))
            {
                e = new Encounter
                {
                    Parent = parent,
                    Key = parent.enemyNameLocalized != null ? parent.enemyNameLocalized.name : null,
                    Name = parent.enemyName,
                    Tier = TierOf(parent),
                    FirstSeenAt = LevelTime,
                };
                encounters[id] = e;
                Plugin.Log.LogInfo($"Encountered {e.Name} ({e.Key}, tier {e.Tier}).");
            }
            return e;
        }

        private static int TierOf(EnemyParent parent)
        {
            // EnemyParent.Difficulty: Difficulty1 / Difficulty2 / Difficulty3
            var s = parent.difficulty.ToString();
            if (s.EndsWith("3")) return 3;
            if (s.EndsWith("2")) return 2;
            return 1;
        }
    }
}
