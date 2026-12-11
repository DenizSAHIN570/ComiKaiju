export function modal(dialog: HTMLDialogElement, open = true) {
  function update(shouldOpen: boolean) {
    if (shouldOpen && !dialog.open) {
      dialog.showModal();
    } else if (!shouldOpen && dialog.open) {
      dialog.close();
    }
  }

  update(open);
  return {
    update,
    destroy: () => update(false),
  };
}
