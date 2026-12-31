import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';

interface WelcomeScreenProps {
  userName?: string;
  onContinue: () => void;
}

const AUTO_CONTINUE_MS = 3800;

export function WelcomeScreen({ userName, onContinue }: WelcomeScreenProps) {
  const [entered, setEntered] = useState(false);
  const [progress, setProgress] = useState(0);

  const firstName = userName?.trim().split(/\s+/)[0] || '';

  useEffect(() => {
    const enterFrame = window.requestAnimationFrame(() => {
      setEntered(true);
    });

    const start = Date.now();
    const interval = window.setInterval(() => {
      const elapsed = Date.now() - start;
      const pct = Math.min(100, (elapsed / AUTO_CONTINUE_MS) * 100);
      setProgress(pct);
      if (pct >= 100) {
        window.clearInterval(interval);
        onContinue();
      }
    }, 40);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === 'Escape' || e.key === ' ') {
        e.preventDefault();
        onContinue();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.cancelAnimationFrame(enterFrame);
      window.clearInterval(interval);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onContinue]);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Boas-vindas ao Abizmar"
      className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-[#f4f49e] px-6 py-12 text-center text-[#6a381f] dark:bg-[#1a0e08] dark:text-[#ffffb3]"
    >
      {/* Subtle warm radial atmosphere */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(168,129,84,0.22)_0%,transparent_62%)] dark:bg-[radial-gradient(circle_at_center,rgba(255,255,179,0.12)_0%,transparent_60%)]"
      />

      <div
        className={`relative z-10 flex w-full max-w-2xl flex-col items-center transition-all duration-700 ease-out motion-reduce:transition-none ${
          entered ? 'translate-y-0 opacity-100 scale-100' : 'translate-y-4 opacity-0 scale-[0.98]'
        }`}
      >
        {/* Official ABIZMAR Logo */}
        <div className="mb-8 inline-flex items-center justify-center overflow-hidden rounded-2xl border border-[#6a381f]/20 bg-[#ffffb3] px-6 py-4 shadow-md dark:border-[#ffffb3]/25 dark:bg-[#ffffb3]">
          <span className="block w-[260px] overflow-hidden sm:w-[360px]">
            <img
              src="/assets/aistudio/file_00000000537091f4b91038e1cf6a0226_b385203b.png"
              alt="Abizmar CRM"
              className="-mt-[13.5%] -mb-[16%] block h-auto w-full max-w-none"
            />
          </span>
        </div>

        {/* Welcome Headline */}
        <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-5xl">
          {firstName ? `Boas-vindas, ${firstName}` : 'Boas-vindas'}
        </h1>

        {/* Requested Tagline Directly Below Welcome */}
        <p className="font-display mt-4 max-w-xl text-base font-bold tracking-[0.14em] uppercase text-[#6a381f]/85 sm:text-xl dark:text-[#ffffb3]/90">
          FAÇA O SEU SONHO SE TORNAR REALIDADE
        </p>

        {/* Subtle Progress Line */}
        <div
          aria-hidden="true"
          className="mt-10 h-1 w-48 overflow-hidden rounded-full bg-[#6a381f]/15 sm:w-64 dark:bg-[#ffffb3]/15"
        >
          <div
            className="h-full rounded-full bg-[#6a381f] transition-[width] duration-75 ease-linear dark:bg-[#ffffb3]"
            style={{ width: `${progress}%` }}
          />
        </div>

        {/* Immediate Enter Action */}
        <button
          type="button"
          onClick={onContinue}
          className="mt-8 inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-xl bg-[#6a381f] px-6 py-2.5 text-sm font-bold text-[#ffffb3] shadow-sm transition-colors hover:bg-[#532a16] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
        >
          <span>Entrar na plataforma</span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
