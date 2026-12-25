import { useTranslation } from "react-i18next";
/**
 * The tools' text picker: `t(Korean, English)` in the app's language. In its
 * own file so that the alert runtime, which every signed-in page loads, does
 * not bring the tool screens' shared UI with it.
 */
export function useText() {
  const { i18n } = useTranslation();
  return (ko: string, en: string) => (i18n.language.startsWith("ko") ? ko : en);
}
