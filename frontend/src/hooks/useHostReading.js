import { useState } from 'react';
import { confirmedBroadcast, hostQuestionSections, hostReadingPlan } from '../questionPresentation';

export function useHostReading(controller, round, timerGeneration) {
  const { adminQuestion, phase, sharedMedia, broadcastRef, scope } = controller;
  const [progress, setProgress] = useState({ scope, timerGeneration, read: [], shown: [] });

  // Recovery can reopen the very same sector and part without a spin. Only in
  // reading does a new timer generation signal a new visit to this question.
  if (progress.scope !== scope || (phase === 'QUESTION_READING' && timerGeneration !== progress.timerGeneration)) {
    setProgress({ scope, timerGeneration, read: [], shown: [] });
  } else {
    const ref = confirmedBroadcast(sharedMedia, broadcastRef);
    if (ref && !progress.shown.includes(ref)) {
      setProgress({ ...progress, shown: [...progress.shown, ref] });
    }
  }

  const sections = hostQuestionSections(adminQuestion, phase);
  const waitingForPlayer = !round?.respondent && (
    (phase === 'QUESTION_READING' && round?.kind === 'superblitz')
    || (phase === 'TEAM_ANSWER' && round?.kind !== 'superblitz')
  );
  const plan = hostReadingPlan(sections, phase, waitingForPlayer, progress.read, progress.shown);
  return {
    ...plan,
    waitingForPlayer,
    toggleRead(id) {
      setProgress((previous) => ({
        ...previous,
        read: previous.read.includes(id) ? previous.read.filter((item) => item !== id) : [...previous.read, id],
      }));
    },
    mediaAction: plan.pending.length ? controller.mediaAction(plan.pending[0]) : null,
  };
}
