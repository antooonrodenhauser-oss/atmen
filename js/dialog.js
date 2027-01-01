// Kleine Rückfrage in den Farben der App (die von Chrome wären hell).
const $ = (id) => document.getElementById(id);

/**
 * @param value vorgegebener Text für das Eingabefeld; ohne ihn ist es eine Ja-Nein-Frage
 * @returns der eingegebene Text (bei Ja-Nein: ''), oder null bei „Abbrechen"
 */
export function ask(question, { ok, value } = {}) {
  const dialog = $('dialog');
  const input = $('dialog-input');
  $('dialog-text').textContent = question;
  $('dialog-ok').textContent = ok;
  input.hidden = value === undefined;
  input.value = value ?? '';
  dialog.returnValue = '';
  dialog.showModal();
  if (!input.hidden) input.select();
  return new Promise((resolve) => {
    dialog.onclose = () => resolve(dialog.returnValue === 'ok' ? input.value : null);
  });
}
