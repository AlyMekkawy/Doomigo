import Image from "next/image";
import { Wordmark } from "@/src/components/brand/Wordmark";
import { TEAM } from "@/src/config/team";
import styles from "./SiteFooter.module.css";

/** Closing band shared by any shell: brand + team on paper, with the landscape's meadow fading in underneath. */
export function SiteFooter() {
  return (
    <footer className={styles.footer}>
      <Image src="/brand/landscape.jpg" alt="" aria-hidden="true" width={2880} height={1040} sizes="100vw" className={styles.field} />

      <div className={styles.inner}>
        <div className={styles.brand}>
          <Wordmark height={26} />
          <p>Plan · Book · Stay · Explore</p>
        </div>
        <span className={styles.divider} aria-hidden="true" />
        <section aria-labelledby="team-title">
          <h2 id="team-title" className={styles.title}>Meet the team</h2>
          <ul className={styles.team}>
            {TEAM.map((m) => (
              <li key={m.name}>
                <a href={m.linkedin} target="_blank" rel="noopener noreferrer" aria-label={`${m.name} on LinkedIn (opens in a new tab)`}>{m.name}</a>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <p className={styles.copy}>© {new Date().getFullYear()} Doomigo</p>
    </footer>
  );
}
