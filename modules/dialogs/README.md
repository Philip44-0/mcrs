# dialogs

The default implementation of the capability `dialog@1` (spec 11.6): one consistent way to show
popups, on the Angular CDK Dialog. Client only. Anybody may replace it with their own module that
provides `dialog@1`.

## Using dialogs in a module

Declare the requirement in `module.json` and inject the service from `@mcrs/core-client` (never from
this module):

```json
{ "requires": ["dialog@1"] }
```

```ts
const dialogs = inject(DIALOG_SERVICE);

// A question:
if (await dialogs.confirm({ title: 'Delete "Soup"?', danger: true, confirmLabel: 'Delete' })) {
  // ...
}

// A component of the module:
const ref = dialogs.open<Item, Item>(EditItem, { title: 'Edit item', data: item, size: 'medium' });
const saved = await ref.closed; // undefined when dismissed
```

Inside the component:

```ts
readonly item = inject(DIALOG_DATA) as Item;
readonly ref = inject(DIALOG_REF) as DialogRef<Item>;
save() { this.ref.close(this.changed); }
```

`close(result?)` on the service closes the dialog on top. Texts are passed already translated.

## Behaviour

- Modal with a focus trap: the focus moves to the first field or button of the content (not to the
  close button), so a form can be typed into at once, and comes back to where it was afterwards.
- Escape, a click on the backdrop and the close button dismiss it (result `undefined`), unless
  `dismissible: false`, which also hides the close button.
- The title is shown in the header and is the dialog's accessible name.
- `small` 24 rem, `medium` (default) 36 rem, `large` 56 rem wide on larger screens. Below 40 rem every
  dialog is a full-width sheet at the bottom, respecting the phone's safe area; the buttons of
  `confirm` are stacked and full width.

## Styles

The CDK only exports its overlay stylesheet for style bundlers, so the module carries a copy
(`client/overlay-styles.ts`, from `@angular/cdk` 22.3, MIT) and adds it with its own styles. Removing
the module removes them. Update the copy together with `@angular/cdk`.
