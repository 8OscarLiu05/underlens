import type { KnowledgeTopic } from '@/core/knowledgeBase';
import { KNOWLEDGE_DISCLAIMER } from '@/core/knowledgeBase';
import { Drawer } from '../ui/Drawer';
import { ReferenceList } from './ReferenceList';
import { TopicSummary } from './TopicText';

/** 问询途中随手看一篇：从右侧抽出来，看完合上，对话还在原处 */
export function TopicDrawer({ topic, onClose }: { topic: KnowledgeTopic; onClose: () => void }) {
  return (
    <Drawer
      title={topic.name}
      note={topic.aliases.length > 0 ? `也叫：${topic.aliases.join('、')}` : topic.system.label}
      label={`${topic.name}的科普`}
      width={720}
      onClose={onClose}
    >
      <div className="drawer-body">
        <TopicSummary summary={topic.summary} />
        {topic.focus.length > 0 && (
          <section className="mt-9">
            <h3 className="text-sub font-semibold">投保时主要看这几项</h3>
            <ul className="topic-points mt-2">
              {topic.focus.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </section>
        )}
        <section className="mt-9">
          <h3 className="text-sub font-semibold">投保前可以准备</h3>
          <ul className="topic-points mt-2">
            {topic.docs.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        </section>
        <div className="mt-9 border-t border-[var(--line)] pt-5">
          <ReferenceList references={topic.references} checkedAt={topic.checkedAt} />
          <p className="mt-3 text-note text-[var(--ink-2)]">{KNOWLEDGE_DISCLAIMER}</p>
        </div>
      </div>
    </Drawer>
  );
}
