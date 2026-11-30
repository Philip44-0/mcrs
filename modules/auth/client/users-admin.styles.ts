/**
 * The styles of the user dialogs (`UserDialog`, `PasswordDialog`): one column, inputs with at least
 * 16 px text (phones do not zoom in), every control at least `--mcrs-tap-target` (44 px) high.
 */
export const USER_DIALOG_STYLES = `
  form {
    display: grid;
    gap: var(--mcrs-space-3);
  }
  p {
    margin: 0;
  }
  label {
    display: grid;
    gap: var(--mcrs-space-1);
    font-weight: 500;
  }
  input:not([type='checkbox']) {
    width: 100%;
    min-height: var(--mcrs-tap-target);
    padding: 0 var(--mcrs-space-2);
    border: 1px solid var(--mcrs-color-border);
    border-radius: var(--mcrs-radius);
    background: var(--mcrs-color-surface);
    color: var(--mcrs-color-text);
    font-size: max(16px, var(--mcrs-font-size-base));
  }
  fieldset {
    display: grid;
    gap: var(--mcrs-space-1);
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    margin-bottom: var(--mcrs-space-1);
    padding: 0;
    font-weight: 500;
  }
  .mcrs-auth-check {
    display: flex;
    align-items: center;
    gap: var(--mcrs-space-2);
    min-height: var(--mcrs-tap-target);
    font-weight: 400;
  }
  .mcrs-auth-check input {
    width: 1.25rem;
    height: 1.25rem;
    margin: 0;
    accent-color: var(--mcrs-color-accent);
  }
  .mcrs-auth-hint {
    color: var(--mcrs-color-muted);
  }
  button {
    width: 100%;
    min-height: var(--mcrs-tap-target);
    border: 1px solid var(--mcrs-color-accent);
    border-radius: var(--mcrs-radius);
    background: var(--mcrs-color-accent);
    color: var(--mcrs-color-on-accent);
    font-weight: 600;
  }
  button.mcrs-auth-danger {
    border-color: var(--mcrs-color-danger);
    background: var(--mcrs-color-danger);
    color: var(--mcrs-color-on-danger);
  }
  button:disabled {
    opacity: 0.6;
  }
  [role='alert'] {
    color: var(--mcrs-color-danger);
  }
`;
