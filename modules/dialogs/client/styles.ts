/**
 * The look of every dialog. Centered with a width by size on larger screens; on small screens a
 * full-width sheet at the bottom with rounded top corners that respects the phone's safe area.
 */
export const DIALOG_STYLES = `
.mcrs-dialog-backdrop {
  background: var(--mcrs-color-backdrop);
}
.mcrs-dialog-panel {
  display: block;
  max-height: 90dvh;
  overflow: auto;
  background: var(--mcrs-color-surface);
  color: var(--mcrs-color-text);
  border-radius: var(--mcrs-radius);
  box-shadow: var(--mcrs-shadow);
}
.mcrs-dialog-panel.mcrs-dialog-small { width: min(24rem, calc(100vw - 2rem)); }
.mcrs-dialog-panel.mcrs-dialog-medium { width: min(36rem, calc(100vw - 2rem)); }
.mcrs-dialog-panel.mcrs-dialog-large { width: min(56rem, calc(100vw - 2rem)); }
.mcrs-dialog-panel .cdk-dialog-container {
  display: block;
  outline: none;
}
.mcrs-dialog-header {
  display: flex;
  align-items: center;
  gap: var(--mcrs-space-2);
  padding: var(--mcrs-space-2) var(--mcrs-space-2) 0 var(--mcrs-space-3);
}
.mcrs-dialog-header h2 {
  flex: 1;
  margin: 0;
  font-size: 1.125rem;
}
.mcrs-dialog-close {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: var(--mcrs-radius);
  background: transparent;
  color: var(--mcrs-color-muted);
}
.mcrs-dialog-body {
  padding: var(--mcrs-space-2) var(--mcrs-space-3) var(--mcrs-space-3);
}
.mcrs-dialog-message {
  margin-top: 0;
}
.mcrs-dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--mcrs-space-2);
  margin-top: var(--mcrs-space-3);
}
.mcrs-dialog-actions button {
  padding: 0 var(--mcrs-space-3);
  border: 1px solid var(--mcrs-color-border);
  border-radius: var(--mcrs-radius);
  background: var(--mcrs-color-surface);
  color: var(--mcrs-color-text);
  font-weight: 600;
}
.mcrs-dialog-actions .mcrs-dialog-primary {
  background: var(--mcrs-color-accent);
  border-color: var(--mcrs-color-accent);
  color: var(--mcrs-color-on-accent);
}
.mcrs-dialog-actions .mcrs-dialog-danger {
  background: var(--mcrs-color-danger);
  border-color: var(--mcrs-color-danger);
  color: var(--mcrs-color-on-danger);
}

/* Small screens: a full-width sheet at the bottom. */
@media (max-width: 40rem) {
  .cdk-global-overlay-wrapper:has(> .mcrs-dialog-panel) {
    align-items: flex-end !important;
    justify-content: stretch !important;
  }
  .mcrs-dialog-panel,
  .mcrs-dialog-panel.mcrs-dialog-small,
  .mcrs-dialog-panel.mcrs-dialog-medium,
  .mcrs-dialog-panel.mcrs-dialog-large {
    width: 100% !important;
    max-width: 100% !important;
    border-radius: calc(var(--mcrs-radius) * 2) calc(var(--mcrs-radius) * 2) 0 0;
    padding-bottom: env(safe-area-inset-bottom);
  }
  .mcrs-dialog-actions {
    flex-direction: column-reverse;
  }
  .mcrs-dialog-actions button {
    width: 100%;
  }
}
`;
