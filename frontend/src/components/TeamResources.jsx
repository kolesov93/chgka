export function TeamResources({ team, compact = false }) {
  const captain = team?.captain;
  const earnedMinutes = team?.earned_minutes ?? 0;
  const credit = team?.credit || {};
  const creditLabel = credit.repayment_scheduled
    ? credit.forced
      ? 'Кредит: обязательный возврат в следующем раунде'
      : 'Кредит: возврат в следующем раунде'
    : credit.debt
      ? 'Кредит: нужно вернуть'
      : credit.used
        ? 'Кредит: использован'
        : null;

  if (!captain && earnedMinutes === 0 && !creditLabel) return null;

  const badgeSpacing = compact ? 'px-2 py-1' : 'px-3 py-1.5';

  return (
    <div className={`flex w-full flex-wrap text-xs font-bold ${compact ? 'gap-1' : 'mb-4 max-w-3xl justify-center gap-2'}`}>
      {captain && (
        <div className={`rounded-full border border-amber-700/60 bg-amber-950/40 text-amber-200 ${badgeSpacing}`}>
          👑 Капитан: {captain.name}
        </div>
      )}
      {earnedMinutes > 0 && (
        <div className={`rounded-full border border-sky-700/60 bg-sky-950/40 text-sky-200 ${badgeSpacing}`}>
          Доп. минуты: {earnedMinutes}
        </div>
      )}
      {creditLabel && (
        <div className={`rounded-full border border-rose-700/60 bg-rose-950/40 text-rose-200 ${badgeSpacing}`}>
          {creditLabel}
        </div>
      )}
    </div>
  );
}
