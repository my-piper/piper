import { Provider } from "@angular/core";
import { tuiValidationErrorsProvider } from "@taiga-ui/core";

/**
 * The app-wide messages `<tui-error>` shows for a field's validation errors,
 * keyed by the error's name (Reactive Forms) or kind (Signal Forms). A form overrides one with its own
 * `tuiValidationErrorsProvider` in the component's `providers`.
 */
export function provideValidationErrors(): Provider {
  return tuiValidationErrorsProvider({
    required: "This field is required.",
    minlength: ({ requiredLength }: { requiredLength: number }) =>
      `Min length ${requiredLength} characters.`,
    maxlength: ({ requiredLength }: { requiredLength: number }) =>
      `Max length ${requiredLength} characters.`,
    // Signal Forms (#688): the error is the context, `{ kind: "maxLength", maxLength }`.
    maxLength: ({ maxLength }: { maxLength: number }) =>
      `Max length ${maxLength} characters.`,
    displayName: "A name cannot contain control characters.",
    email: "Enter a valid email.",
    pattern: "Invalid format.",
    passwordMismatch: "Passwords do not match.",
  });
}
