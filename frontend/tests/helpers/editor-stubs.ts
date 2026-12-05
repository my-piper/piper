import { Component, forwardRef, Input, input, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from "@angular/forms";
import { EditorComponent, MonacoEditorModule } from "ngx-monaco-editor-v2";

/**
 * Stand-in for ngx-monaco-editor's `<ngx-monaco-editor>`: the same selector,
 * `options` and `model` inputs and ControlValueAccessor contract, rendered as a textarea so
 * specs can read and type text. Real Monaco is exercised by the browser suite.
 * Like Monaco, it shows a written value at once, whatever its host's change
 * detection: the text is a signal.
 */
@Component({
  selector: "ngx-monaco-editor",
  template: `<textarea
    class="monaco-stub"
    [attr.data-language]="options()?.language"
    [value]="value()"
    [disabled]="disabled()"
    (input)="type($any($event.target).value)"
    (blur)="onTouched()"
  ></textarea>`,
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => MonacoEditorStubComponent),
      multi: true,
    },
  ],
})
export class MonacoEditorStubComponent implements ControlValueAccessor {
  readonly options = input<{
    language?: string;
    [key: string]: unknown;
  }>({});

  /** Read-only content (`{ language, value }`), as io-value binds it. */
  @Input()
  set model(model: { value?: string } | null) {
    this.value.set(model?.value ?? "");
  }

  readonly value = signal("");
  readonly disabled = signal(false);

  onChange: (value: string) => void = () => {};
  onTouched: () => void = () => {};

  writeValue(value: string | null): void {
    this.value.set(value ?? "");
  }

  registerOnChange(fn: (value: string) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.disabled.set(disabled);
  }

  type(value: string) {
    this.value.set(value);
    this.onChange(value);
  }
}

/**
 * Renders MonacoEditorStubComponent wherever a component imports
 * MonacoEditorModule: real Monaco starts web workers that fail in the test
 * runner after the spec ends. Call before configuring the testing module.
 */
export function stubMonacoEditor() {
  TestBed.overrideModule(MonacoEditorModule, {
    remove: { imports: [EditorComponent], exports: [EditorComponent] },
    add: {
      imports: [MonacoEditorStubComponent],
      exports: [MonacoEditorStubComponent],
    },
  });
}

/** Replaces the text of a stubbed editor as if the user typed it. */
export function typeInto(textarea: HTMLTextAreaElement, text: string) {
  textarea.value = text;
  textarea.dispatchEvent(new Event("input"));
}
