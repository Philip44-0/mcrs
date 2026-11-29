/**
 * The styles of the auth screens (login, setup, password change): one column, full width on a phone,
 * at most 24 rem on larger screens, big enough to hit with a thumb (the core tokens make inputs and
 * buttons at least 44 px).
 */
export const AUTH_FORM_STYLES = `
  :host {
    display: block;
  }
  .mcrs-auth,
  form {
    display: grid;
    gap: var(--mcrs-space-3);
    max-width: 24rem;
    margin: var(--mcrs-space-3) auto;
  }
  h1 {
    margin: 0;
    font-size: 1.5rem;
  }
  label {
    display: grid;
    gap: var(--mcrs-space-1);
    font-weight: 500;
  }
  input {
    width: 100%;
    padding: 0 var(--mcrs-space-2);
    border: 1px solid var(--mcrs-color-border);
    border-radius: var(--mcrs-radius);
    background: var(--mcrs-color-surface);
    color: var(--mcrs-color-text);
    font-size: max(16px, var(--mcrs-font-size-base)); /* 16 px or more: phones do not zoom in */
  }
  button {
    width: 100%;
    border: 1px solid var(--mcrs-color-border);
    border-radius: var(--mcrs-radius);
    background: var(--mcrs-color-surface);
    color: var(--mcrs-color-text);
    font-weight: 600;
  }
  .mcrs-auth-primary,
  button[type='submit'] {
    background: var(--mcrs-color-accent);
    border-color: var(--mcrs-color-accent);
    color: var(--mcrs-color-on-accent);
  }
  button:disabled {
    opacity: 0.6;
  }
  .mcrs-auth-choose {
    display: grid;
    gap: var(--mcrs-space-3);
  }
  .mcrs-auth-choose p,
  .mcrs-auth-notice {
    margin: 0;
    color: var(--mcrs-color-muted);
  }
  .mcrs-auth-error,
  [role='alert'] {
    margin: 0;
    color: var(--mcrs-color-danger);
  }
`;
