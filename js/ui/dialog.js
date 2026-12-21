import { button, el, group } from './dom.js';

export function mount(container, { message, details, buttons }) {
  const dialog = el('dialog', 'dialog');
  const body = el('p', 'dialog-message');
  body.append(message);
  body.setAttribute('aria-live', 'polite');
  dialog.append(body);
  if (details?.length) {
    const list = el('ul', 'dialog-details');
    for (const detail of details) list.append(el('li', '', detail));
    dialog.append(list);
  }
  dialog.addEventListener('cancel', event => event.preventDefault());
  function destroy() {
    dialog.close();
    dialog.remove();
  }
  if (buttons.length) {
    const actions = group('actions');
    for (const { label, kind, onClick } of buttons) {
      actions.append(button(label, () => {
        destroy();
        onClick?.();
      }, kind));
    }
    dialog.append(actions);
  }
  container.append(dialog);
  dialog.showModal();
  return { destroy };
}

export function showDialog(container, options) {
  return { close: mount(container, options).destroy };
}
