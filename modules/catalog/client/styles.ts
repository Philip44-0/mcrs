/** Forms in the catalog's dialogs: one column, full-width inputs and button, 16 px text on phones. */
export const CATALOG_FORM_STYLES = `
  form {
    display: grid;
    gap: var(--mcrs-space-3);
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
    font-size: max(16px, var(--mcrs-font-size-base));
  }
  button {
    width: 100%;
    border: 1px solid var(--mcrs-color-accent);
    border-radius: var(--mcrs-radius);
    background: var(--mcrs-color-accent);
    color: var(--mcrs-color-on-accent);
    font-weight: 600;
  }
  .mcrs-catalog-error {
    margin: 0;
    color: var(--mcrs-color-danger);
  }
`;
