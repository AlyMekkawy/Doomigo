import styles from "./Shell.module.css";

/** First focusable element of every shell (WCAG 2.4.1). Target: <main id="main" tabIndex={-1}>. */
export function SkipLink() {
  return <a href="#main" className={styles.skip}>Skip to content</a>;
}
