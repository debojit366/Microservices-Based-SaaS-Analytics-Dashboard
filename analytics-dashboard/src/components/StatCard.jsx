// Render one metric with a localized number, icon, and optional comparison or explanation.
export default function StatCard({ title, value, icon: Icon, color, detail }) {
  return (
    <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 flex items-center justify-between">
      <div className="min-w-0 pr-2">
        <p className="text-sm font-medium text-slate-600">
          {title}
        </p>
        <h3 className="text-3xl font-bold text-gray-900 mt-1 truncate">
          {value !== undefined && value !== null ? value.toLocaleString() : 0}
        </h3>
        {detail && <p className="mt-1 text-xs text-slate-500">{detail}</p>}
      </div>
      <div className={`p-3 rounded-xl shrink-0 ${color}`}>
        <Icon className="w-6 h-6 text-white" />
      </div>
    </div>
  );
}
