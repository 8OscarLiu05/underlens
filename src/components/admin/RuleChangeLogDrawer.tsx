import {
  RULE_CHANGE_ACTION_LABEL,
  ruleLibraryVersion,
  type RuleChangeEntry,
} from '@/core/ruleChangeLog';
import { Drawer } from '../ui/Drawer';

interface RuleChangeLogDrawerProps {
  entries: RuleChangeEntry[];
  onClose: () => void;
}

/** 规则修改记录：用来回答“为什么同一个客户上周和这周结论不一样” */
export function RuleChangeLogDrawer({ entries, onClose }: RuleChangeLogDrawerProps) {
  return (
    <Drawer
      title="规则修改记录"
      note={`当前规则库版本 ${ruleLibraryVersion(entries)}，最多保留最近 300 条`}
      label="规则修改记录"
      width={760}
      onClose={onClose}
    >
      <div className="drawer-body">
        {entries.length === 0 ? (
          <p className="text-[var(--ink-2)]">还没有修改过规则。新建、修改、停用、删除或导入规则后，这里会逐条记下。</p>
        ) : (
          <ol className="divide-y divide-[var(--line)]">
            {entries.map((entry) => (
              <li key={entry.id} className="py-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <span className="font-semibold">{RULE_CHANGE_ACTION_LABEL[entry.action] ?? entry.action}</span>
                  <span className="text-note text-[var(--ink-2)]">
                    {entry.at} · {entry.operator}
                  </span>
                </div>
                <p className="mt-1">{entry.summary}</p>
                {entry.impact && <p className="text-note text-[var(--ink-2)]">{entry.impact}</p>}
                {entry.changes && entry.changes.length > 0 && (
                  <table className="mt-2 w-full text-note">
                    <thead className="text-left text-[var(--ink-2)]">
                      <tr>
                        <th className="w-[7em] py-1 pr-3 font-normal">字段</th>
                        <th className="py-1 pr-3 font-normal">改前</th>
                        <th className="py-1 font-normal">改后</th>
                      </tr>
                    </thead>
                    <tbody>
                      {entry.changes.map((c) => (
                        <tr key={c.field} className="align-top">
                          <td className="py-1 pr-3 text-[var(--ink-2)]">{c.field}</td>
                          <td className="py-1 pr-3 break-all line-through decoration-[var(--line)]">{c.before}</td>
                          <td className="py-1 break-all">{c.after}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>
    </Drawer>
  );
}
