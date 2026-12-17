import { useState } from 'react';
import type { CaseFeedback } from '@/core/feedback';
import type { RuleChangeEntry } from '@/core/ruleChangeLog';
import type {
  CaseReviewUpdate,
  CustomerFacts,
  DiseaseTreeRecord,
  ProductRecord,
  RuleRecord,
  SalesCardConfig,
  UnderwritingCaseRecord,
} from '@/core/types';
import { ADMIN_GROUNDS } from '../plate/palettes';
import { AdminOverview } from './AdminOverview';
import type { AskDraft } from './CaseExchangePanel';
import { CaseReviewView } from './CaseReviewView';
import { KnowledgeView } from './KnowledgeView';
import { ProductManagerView } from './ProductManagerView';
import { RuleLibraryView, type RuleLibrarySeed } from './RuleLibraryView';

export type AdminTabKey = 'overview' | 'rules' | 'products' | 'cases' | 'knowledge';

interface AdminWorkspaceProps {
  initialTab?: AdminTabKey;
  storageLabel: string;
  rules: RuleRecord[];
  products: ProductRecord[];
  diseaseTrees: DiseaseTreeRecord[];
  cases: UnderwritingCaseRecord[];
  /** 客户评价，按案件编号 */
  feedback: Record<string, CaseFeedback>;
  ruleChangeLog?: RuleChangeEntry[];
  salesCard: SalesCardConfig;
  /** 返回一句话：谁的结论会变 */
  onSaveRule: (rule: RuleRecord) => Promise<string>;
  onToggleRule: (ruleCode: string, enabled: boolean) => Promise<string>;
  onDeleteRule: (ruleCode: string) => Promise<void>;
  onImportRulesMerge: (rules: RuleRecord[]) => Promise<void>;
  onReplaceAllRules: (rules: RuleRecord[]) => Promise<void>;
  onResetRulesSeed: () => Promise<void>;
  onSaveProduct: (product: ProductRecord) => Promise<void>;
  onDeleteProduct: (id: string) => Promise<void>;
  onUpdateCaseReview: (review: CaseReviewUpdate) => Promise<void>;
  onReviseCase: (record: UnderwritingCaseRecord, facts: CustomerFacts, by: string, reason: string) => Promise<void>;
  onAskCustomer: (record: UnderwritingCaseRecord, ask: AskDraft) => Promise<void>;
  onWithdrawAsk: (record: UnderwritingCaseRecord) => Promise<void>;
  onDeleteCase: (caseId: number) => Promise<void>;
}

const NAV_ITEMS: Array<{ key: AdminTabKey; label: string }> = [
  { key: 'overview', label: '概览' },
  { key: 'rules', label: '规则库' },
  { key: 'products', label: '产品管理' },
  { key: 'cases', label: '核保结论管理' },
  { key: 'knowledge', label: '医学知识库' },
];

export function AdminWorkspace(props: AdminWorkspaceProps) {
  const [tab, setTab] = useState<AdminTabKey>(props.initialTab || 'overview');
  const [jumpCaseNo, setJumpCaseNo] = useState<string | null>(null);
  const [ruleSeed, setRuleSeed] = useState<RuleLibrarySeed>({});

  const pendingCount = props.cases.filter((c) => c.reviewStatus === '待复核').length;

  const handleInspectCase = (caseNo: string) => {
    setJumpCaseNo(caseNo);
    setTab('cases');
  };

  const openRules = (seed: RuleLibrarySeed) => {
    setRuleSeed(seed);
    setTab('rules');
  };

  return (
    <div className="relative h-full">
      <div
        className="rail field-to-rail no-print"
        style={{ backgroundColor: ADMIN_GROUNDS[tab] }}
      />
      {/* 左侧核保后台导航（前 4 栏对齐 Slide 32 / 34） */}
      <aside className="rail-nav no-print">
        <nav aria-label="核保工作台栏目" className="flex flex-col items-start gap-2.5 text-item">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.key}
              type="button"
              aria-current={tab === item.key ? 'page' : undefined}
              onClick={() => {
                setRuleSeed({});
                setTab(item.key);
              }}
              className="navitem"
            >
              <span className="dot" />
              {item.label}
              {item.key === 'cases' && pendingCount > 0 && (
                <span title={`${pendingCount} 件待复核`} className="text-fine font-normal">
                  {pendingCount}
                </span>
              )}
            </button>
          ))}
        </nav>
        <p className="text-fine leading-[1.7] text-[var(--ink-2)]">{props.storageLabel}</p>
      </aside>

      {/* 右侧主业务区 */}
      <div key={tab} className="desk">
        {tab === 'overview' && (
          <AdminOverview
            rules={props.rules}
            products={props.products}
            diseaseTrees={props.diseaseTrees}
            cases={props.cases}
            feedback={props.feedback}
            onNavigateTab={setTab}
            onOpenRules={openRules}
            onInspectCase={handleInspectCase}
          />
        )}

        {tab === 'rules' && (
          <RuleLibraryView
            key={JSON.stringify(ruleSeed)}
            rules={props.rules}
            cases={props.cases}
            diseaseTrees={props.diseaseTrees}
            seed={ruleSeed}
            onSaveRule={props.onSaveRule}
            onToggleRule={props.onToggleRule}
            onDeleteRule={props.onDeleteRule}
            onImportMerge={props.onImportRulesMerge}
            onReplaceAll={props.onReplaceAllRules}
            onResetSeed={props.onResetRulesSeed}
            changeLog={props.ruleChangeLog}
          />
        )}

        {tab === 'products' && (
          <ProductManagerView
            products={props.products}
            rules={props.rules}
            onSaveProduct={props.onSaveProduct}
            onDeleteProduct={props.onDeleteProduct}
          />
        )}

        {tab === 'cases' && (
          <CaseReviewView
            cases={props.cases}
            feedback={props.feedback}
            initialSelectedCaseNo={jumpCaseNo}
            onClearInitialCase={() => setJumpCaseNo(null)}
            rules={props.rules}
            diseaseTrees={props.diseaseTrees}
            onUpdateReview={props.onUpdateCaseReview}
            onReviseCase={props.onReviseCase}
            onAskCustomer={props.onAskCustomer}
            onWithdrawAsk={props.onWithdrawAsk}
            onDeleteCase={props.onDeleteCase}
          />
        )}

        {tab === 'knowledge' && (
          <KnowledgeView
            rules={props.rules}
            diseaseTrees={props.diseaseTrees}
            salesCard={props.salesCard}
            onOpenRules={openRules}
          />
        )}
      </div>
    </div>
  );
}
