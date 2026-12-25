import { useRef, type SyntheticEvent } from "react";
import { insertIntoExpression } from "./expression";

/**
 * The caret of an expression field that an on-screen keypad writes into. It
 * starts after a saved expression, so the first key continues it.
 */
export function useExpressionCaret(
  expression: string,
  store: (expression: string) => void
) {
  const inputRef = useRef<HTMLInputElement>(null),
    cursorRef = useRef({ start: expression.length, end: expression.length });
  const write = (next: string, caret: number) => {
    store(next);
    cursorRef.current = { start: caret, end: caret };
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(caret, caret);
    });
  };
  const insert = (text: string) => {
    const { start, end } = cursorRef.current,
      next = insertIntoExpression(expression, start, end, text);
    write(next.expression, next.caret);
  };
  /** Deletes at the caret, or the selection. */
  const backspace = () => {
    const { start, end } = cursorRef.current,
      from = start === end ? Math.max(0, start - 1) : start;
    write(expression.slice(0, from) + expression.slice(end), from);
  };
  const onSelect = (event: SyntheticEvent<HTMLInputElement>) => {
    cursorRef.current = {
      start: event.currentTarget.selectionStart ?? expression.length,
      end: event.currentTarget.selectionEnd ?? expression.length,
    };
  };
  return { inputRef, cursorRef, insert, backspace, onSelect };
}
