export function confirmedActiveShift(shift) {
  return shift && typeof shift.id === 'string' && shift.id.length > 0 && shift.isActive === true && !shift.endTime
    ? shift
    : null;
}

export function isCurrentSession(current, expected) {
  return current?.token === expected?.token && current?.userId === expected?.userId;
}
