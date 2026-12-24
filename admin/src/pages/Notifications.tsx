import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createColumnHelper } from '@tanstack/react-table';
import { DataTable } from '@/components/DataTable';
import { StatusBadge } from '@/components/StatusBadge';
import { useAdminData } from '@/hooks/useAdminData';
import { fetchNotificationTemplates } from '@/lib/queries';

interface TemplateRow {
  id: string;
  slug: string;
  category: string;
  channels: string[];
  title_template: string;
  body_template: string;
  is_active: boolean;
  status: string;
  updated_at: string;
}

const col = createColumnHelper<TemplateRow>();

// Section order when showing every category; anything else follows alphabetically.
const CATEGORY_ORDER = ['lessons', 'family', 'fans', 'invites', 'email', 'tournament', 'travel', 'payments', 'guest', 'operator', 'system'];
const CATEGORY_LABEL: Record<string, string> = {
  lessons: 'Lessons', family: 'Family reminders', fans: 'Fans', invites: 'Invites', email: 'Email import',
  tournament: 'Tournament', travel: 'Travel', payments: 'Payments', guest: 'Guest', operator: 'Operator (to you)', system: 'System',
};
// Every template fits on one page so category sections never split across pages.
const PAGE_SIZE = 200;

function groupByCategory(rows: TemplateRow[]): [string, TemplateRow[]][] {
  const groups = new Map<string, TemplateRow[]>();
  for (const r of rows) groups.set(r.category, [...(groups.get(r.category) ?? []), r]);
  const rank = (c: string) => (CATEGORY_ORDER.includes(c) ? CATEGORY_ORDER.indexOf(c) : CATEGORY_ORDER.length);
  return [...groups.entries()].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b));
}

const columns = [
  col.accessor('status', {
    header: 'Status',
    cell: (info) => <StatusBadge value={info.getValue()} />,
  }),
  col.accessor('is_active', {
    header: 'Active',
    cell: (info) => (
      <span
        className={`inline-block h-2.5 w-2.5 rounded-full ${
          info.getValue() ? 'bg-sage' : 'bg-stone/40'
        }`}
        title={info.getValue() ? 'Active' : 'Inactive'}
      />
    ),
  }),
  col.accessor('slug', {
    header: 'Name',
    cell: (info) => (
      <span className="font-mono text-xs">{info.getValue()}</span>
    ),
  }),
  col.accessor('category', {
    header: 'Category',
    cell: (info) => (
      <span className="text-sm">{CATEGORY_LABEL[info.getValue()] ?? info.getValue()}</span>
    ),
  }),
  col.accessor('channels', {
    header: 'Channels',
    cell: (info) => (
      <div className="flex gap-1">
        {(info.getValue() ?? []).map((ch) => (
          <StatusBadge key={ch} value={ch} />
        ))}
      </div>
    ),
  }),
  col.accessor('title_template', {
    header: 'Title',
    cell: (info) => (
      <span className="max-w-xs truncate block">{info.getValue()}</span>
    ),
  }),
  col.accessor('updated_at', {
    header: 'Updated',
    cell: (info) => new Date(info.getValue()).toLocaleDateString(),
  }),
];

export function Notifications() {
  const navigate = useNavigate();
  const [channelFilter, setChannelFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(0);

  const { data, loading } = useAdminData(
    () =>
      fetchNotificationTemplates({
        channel: channelFilter || undefined,
        category: categoryFilter || undefined,
        status: statusFilter || undefined,
        page,
        pageSize: PAGE_SIZE,
      }),
    [channelFilter, categoryFilter, statusFilter, page]
  );

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-bold text-bark">Message Library</h1>
      </div>

      <div className="mb-4 flex items-center gap-3">
        <select
          value={channelFilter}
          onChange={(e) => {
            setChannelFilter(e.target.value);
            setPage(0);
          }}
          className="rounded-md border border-frost px-2 py-1.5 text-sm text-bark"
        >
          <option value="">All channels</option>
          <option value="push">Push</option>
          <option value="email">Email</option>
          <option value="sms">SMS</option>
        </select>
        <select
          value={categoryFilter}
          onChange={(e) => {
            setCategoryFilter(e.target.value);
            setPage(0);
          }}
          className="rounded-md border border-frost px-2 py-1.5 text-sm text-bark"
        >
          <option value="">All categories</option>
          {CATEGORY_ORDER.map((c) => (
            <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(0);
          }}
          className="rounded-md border border-frost px-2 py-1.5 text-sm text-bark"
        >
          <option value="">All statuses</option>
          <option value="draft">Draft</option>
          <option value="published">Published</option>
        </select>
      </div>

      {loading ? (
        <p className="text-sm text-stone">Loading...</p>
      ) : (
        <>
          {categoryFilter ? (
            <DataTable<TemplateRow>
              data={(data as TemplateRow[]) ?? []}
              columns={columns}
              onRowClick={(row) => navigate(`/admin/notifications/${row.id}`)}
            />
          ) : (
            groupByCategory((data as TemplateRow[]) ?? []).map(([category, rows]) => (
              <section key={category} className="mb-6">
                <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-stone">
                  {CATEGORY_LABEL[category] ?? category} <span className="font-normal">· {rows.length}</span>
                </h2>
                <DataTable<TemplateRow>
                  data={rows}
                  columns={columns}
                  onRowClick={(row) => navigate(`/admin/notifications/${row.id}`)}
                />
              </section>
            ))
          )}
          <div className="mt-4 flex items-center gap-2">
            <button
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={page === 0}
              className="rounded border border-frost px-3 py-1 text-sm text-bark disabled:opacity-40"
            >
              Previous
            </button>
            <span className="text-sm text-stone">Page {page + 1}</span>
            <button
              onClick={() => setPage((p) => p + 1)}
              disabled={(data?.length ?? 0) < PAGE_SIZE}
              className="rounded border border-frost px-3 py-1 text-sm text-bark disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </>
      )}
    </div>
  );
}
