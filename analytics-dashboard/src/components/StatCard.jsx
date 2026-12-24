export default function StatCard({ title, value, icon: Icon, detail, featured = false }) {
  return (
    <article className={`panel metric ${featured ? "metric-featured" : ""}`}>
      <div className="metric-heading">
        <span className="metric-icon"><Icon size={17} aria-hidden="true" /></span>
        <h2>{title}</h2>
      </div>
      <p className="metric-value">{value?.toLocaleString() ?? "—"}</p>
      <p className="metric-detail">{detail}</p>
    </article>
  );
}
