export function getSensorAlertTransition(previousState, nextState) {
  const previousHadUncalibratedEpisode = previousState === 'uncalibrated'
    || previousState === 'uncalibrated-invalid';
  const trackedNextState = nextState === 'invalid' && previousHadUncalibratedEpisode
    ? 'uncalibrated-invalid'
    : nextState;

  return {
    nextState: trackedNextState,
    recordDisconnected: nextState === 'invalid'
      && previousState !== 'invalid'
      && previousState !== 'uncalibrated-invalid',
    recordUncalibrated: nextState === 'uncalibrated' && !previousHadUncalibratedEpisode,
    resolveUncalibrated: nextState === 'valid'
      && (previousHadUncalibratedEpisode || previousState !== 'valid'),
  };
}
