import { Skeleton, SkeletonGroup, SkeletonText } from "@/src/components/ui";
import styles from "./hotel.module.css";

/** C-05 route loading: shaped like the page (title, photos, sections and the stay card), announced once. */
export default function Loading() {
  return (
    <div className={styles.page}>
      <SkeletonGroup label="Loading hotel" className={styles.loading}>
        <Skeleton width="45%" height={36} radius="sm" />
        <Skeleton width="65%" height={16} />
        <div className={styles.loadingMedia}>
          <Skeleton width="100%" height="100%" radius="xs" />
        </div>
        <div className={styles.loadingBody}>
          <div className={styles.loadingMain}>
            <Skeleton width="30%" height={28} radius="sm" />
            <SkeletonText lines={4} />
            <Skeleton width="30%" height={28} radius="sm" />
            <Skeleton height={96} radius="lg" />
            <Skeleton height={96} radius="lg" />
          </div>
          <div className={styles.loadingAside}>
            <Skeleton height={240} radius="lg" />
          </div>
        </div>
      </SkeletonGroup>
    </div>
  );
}
