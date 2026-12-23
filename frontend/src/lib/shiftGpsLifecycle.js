export function createShiftGpsLifecycle({
  socket,
  documentRef = typeof document === 'undefined' ? null : document,
  windowRef = typeof window === 'undefined' ? null : window,
  getActiveShift,
  onActiveShift,
  startTracking,
  stopTracking,
  autoSync = true
}) {
  let disposed = false;
  let generation = 0;
  let hasSynced = false;
  let inFlight = null;
  const isVisible = () => !documentRef || documentRef.visibilityState !== 'hidden';

  function applyShift(shift) {
    const current = shift || null;
    onActiveShift(current);
    if (current && isVisible() && (!socket || socket.connected)) startTracking();
    else stopTracking(Boolean(socket?.connected));
    return current;
  }

  function applyInitial(shift) {
    if (disposed || hasSynced) return false;
    generation++;
    applyShift(shift);
    return true;
  }

  async function sync() {
    if (disposed) return null;
    hasSynced = true;
    if (inFlight) return inFlight;
    const request = ++generation;
    const pending = (async () => {
      try {
        const shift = await getActiveShift();
        if (disposed || request !== generation) return null;
        return applyShift(shift);
      } catch {
        if (!disposed && request === generation) stopTracking(false);
        return null;
      }
    })();
    inFlight = pending;
    try { return await pending; }
    finally { if (inFlight === pending) inFlight = null; }
  }

  const onConnect = () => { void sync(); };
  const onDisconnect = () => { generation++; inFlight = null; stopTracking(false); };
  const onVisibilityChange = () => {
    if (isVisible()) void sync();
    else { generation++; inFlight = null; stopTracking(Boolean(socket?.connected)); }
  };
  const onOnline = () => { void sync(); };
  const onOffline = () => { generation++; inFlight = null; stopTracking(false); };
  const onPageHide = () => { generation++; inFlight = null; stopTracking(Boolean(socket?.connected)); };
  const onShiftEnded = () => { void sync(); };

  socket?.on?.('connect', onConnect);
  socket?.on?.('disconnect', onDisconnect);
  socket?.on?.('shift_ended', onShiftEnded);
  documentRef?.addEventListener?.('visibilitychange', onVisibilityChange);
  windowRef?.addEventListener?.('online', onOnline);
  windowRef?.addEventListener?.('offline', onOffline);
  windowRef?.addEventListener?.('focus', onOnline);
  windowRef?.addEventListener?.('pageshow', onOnline);
  windowRef?.addEventListener?.('pagehide', onPageHide);
  if (autoSync) void sync();

  return {
    sync,
    applyInitial,
    dispose() {
      disposed = true;
      generation++;
      socket?.off?.('connect', onConnect);
      socket?.off?.('disconnect', onDisconnect);
      socket?.off?.('shift_ended', onShiftEnded);
      documentRef?.removeEventListener?.('visibilitychange', onVisibilityChange);
      windowRef?.removeEventListener?.('online', onOnline);
      windowRef?.removeEventListener?.('offline', onOffline);
      windowRef?.removeEventListener?.('focus', onOnline);
      windowRef?.removeEventListener?.('pageshow', onOnline);
      windowRef?.removeEventListener?.('pagehide', onPageHide);
      stopTracking(Boolean(socket?.connected));
    }
  };
}
