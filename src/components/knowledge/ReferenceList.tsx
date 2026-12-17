import type { MedicalReference } from '@/core/types';
import { LinkOut } from '../ui/LinkOut';

interface ReferenceListProps {
  references: MedicalReference[];
  checkedAt: string;
}

/** 出处清单：正文来源与只供查阅的指南分开标，能点开的给链接 */
export function ReferenceList({ references, checkedAt }: ReferenceListProps) {
  return (
    <ul className="space-y-1 text-note text-[var(--ink-2)]">
      {references.map((ref) => (
        <li key={ref.name} className="flex flex-wrap items-baseline gap-x-3">
          <span>
            {ref.link_type === 'article' ? '科普出处' : '相关指南'}：{ref.name}
            {ref.reviewed && `（${ref.reviewed.replace('-', ' 年 ').replace(' 0', ' ')} 月更新）`}
          </span>
          {ref.url && (
            <LinkOut href={ref.url}>{ref.link_type === 'article' ? '查看原文' : '查看题录'}</LinkOut>
          )}
        </li>
      ))}
      <li>出处核对日期：{checkedAt}。相关指南只核对了名称与刊期，供进一步查阅。</li>
    </ul>
  );
}
