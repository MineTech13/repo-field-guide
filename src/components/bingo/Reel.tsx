import { useEffect, useState } from 'preact/hooks';

/**
 * A rolled result that reels through its options when it appears, slows down and lands.
 * It's only for show: the result was fixed when the card was made, so everyone sees the same.
 */
export function Reel({ pick, pool, delay }: { pick: string; pool: string[]; delay: number }) {
  const [step, setStep] = useState<number | null>(() => (typeof matchMedia === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches && pool.length > 1 ? 0 : null));

  useEffect(() => {
    if (step === null) return;
    let timer: ReturnType<typeof setTimeout>;
    const start = Date.now();
    const next = (i: number) => {
      const t = (Date.now() - start) / delay;
      if (t >= 1) return setStep(null);
      setStep(i);
      timer = setTimeout(() => next(i + 1), 60 + 200 * t * t * t);
    };
    next(0);
    return () => clearTimeout(timer);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (step === null) return <span class="sq-pick landed">{pick}</span>;
  return (
    <span class="sq-pick reeling" aria-label="Spinning">
      {/* The key restarts the roll-in for every new name. */}
      <span key={step}>{pool[step % pool.length]}</span>
    </span>
  );
}
