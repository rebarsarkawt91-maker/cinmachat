import { Timer } from "lucide-react";

/** Kept outside the filtered media subtree so the family notice stays readable. */
export function SceneBlurNotice({ active, remainingSeconds }: {
  active: boolean;
  remainingSeconds?: number | null;
}) {
  if (!active) return null;
  const total = remainingSeconds === null || remainingSeconds === undefined
    ? null
    : Math.max(0, remainingSeconds);
  const timerText = total === null
    ? "--:--"
    : `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`
      .replace(/[0-9]/g, digit => "٠١٢٣٤٥٦٧٨٩"[Number(digit)]);
  return <div data-testid="scene-blur-notice" role="status" dir="rtl" lang="ckb"
    className="pointer-events-none absolute inset-0 z-[44] flex items-center justify-center bg-black/35 px-6 py-20 text-center text-white backdrop-blur-[48px]">
    <div className="max-w-xl space-y-3 kurdish-text">
      <div className="flex items-center justify-center gap-3 sm:gap-4">
        <span dir="ltr" className="inline-block rounded-3xl border border-red-500/40 bg-red-950/30 px-6 py-3 text-5xl font-black leading-none text-red-500 sm:text-7xl">+١٨</span>
        <span data-testid="scene-blur-countdown" role="timer"
          aria-label={timerText === "--:--" ? "کاتی ماوەی داپۆشین نادیارە" : `ماوەی داپۆشین ${timerText}`}
          title="ماوەی ماوە بۆ تەواوبوونی داپۆشین"
          className="inline-flex min-h-12 items-center gap-2 rounded-2xl border border-amber-400/35 bg-black/70 px-3 py-2 text-xl font-black tabular-nums text-amber-300 shadow-lg backdrop-blur sm:min-h-14 sm:px-4 sm:text-2xl">
          <Timer className="h-5 w-5 shrink-0 sm:h-6 sm:w-6" aria-hidden="true" />
          <bdi dir="ltr">{timerText}</bdi>
        </span>
      </div>
      <p className="text-sm font-bold leading-7 sm:text-base sm:leading-8">
        ئێمە چاودێری دیمەنی نەشیاو دەکەین بۆ شاردنەوەی لەبەر خێزان و منداڵان.
        تکایە تۆش هاوکار بە؛ هەرکات دیمەنێکی نەشیاوت بینی، لە وەتسئەپەکەمان ئاگادارمان بکەرەوە.
      </p>
    </div>
  </div>;
}
