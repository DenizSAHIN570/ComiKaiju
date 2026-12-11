export function shouldIgnoreReaderShortcut(event: KeyboardEvent): boolean {
  if (
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey
  ) {
    return true;
  }

  const target = event.target;
  return (
    target instanceof Element &&
    (Boolean(
      target.closest(
        'button, input, select, textarea, a[href], summary, [role="dialog"]',
      ),
    ) ||
      (target instanceof HTMLElement && target.isContentEditable === true))
  );
}
