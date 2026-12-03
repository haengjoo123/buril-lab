import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Loader2, Trash2 } from 'lucide-react';
import { deleteGuestSearchAnalytics, hasGuestSearchAnalytics } from '../services/searchAnalyticsService';

interface PrivacyPolicyViewProps {
    onBack: () => void;
}

export const PrivacyPolicyView: React.FC<PrivacyPolicyViewProps> = ({ onBack }) => {
    const { i18n } = useTranslation();
    const isKorean = i18n.language.startsWith('ko');

    return (
        <div className="min-h-screen bg-slate-950 text-slate-200">
            <div className="sticky top-0 z-50 bg-slate-900/80 backdrop-blur-md border-b border-slate-800">
                <div className="max-w-3xl mx-auto px-4 h-14 flex items-center justify-between">
                    <button
                        onClick={onBack}
                        className="p-2 -ml-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors flex items-center gap-2"
                    >
                        <ArrowLeft className="w-5 h-5" />
                        <span className="text-sm font-medium">{isKorean ? '뒤로가기' : 'Back'}</span>
                    </button>
                    <div className="font-semibold text-slate-100">
                        {isKorean ? '개인정보처리방침' : 'Privacy Policy'}
                    </div>
                    <div className="w-20" />
                </div>
            </div>

            <div className="max-w-3xl mx-auto px-6 py-12 pb-24">
                <div className="text-center mb-12">
                    <div className="text-sm text-blue-400 font-medium tracking-widest uppercase mb-2">BurilLab</div>
                    <h1 className="text-3xl font-bold text-white mb-3">
                        {isKorean ? '개인정보처리방침' : 'Privacy Policy'}
                    </h1>
                    <p className="text-sm text-slate-400">
                        {isKorean ? '최종 수정일: 2026년 11월 29일' : 'Last updated: November 29, 2026'}
                    </p>
                </div>

                {isKorean ? <KoreanPolicy /> : <EnglishPolicy />}
                <GuestAnalyticsDeletion isKorean={isKorean} />

                <div className="mt-16 pt-8 border-t border-slate-800 text-center text-slate-400 text-sm">
                    &copy; 2026 BurilLab. All rights reserved.
                </div>
            </div>
        </div>
    );
};

const Section: React.FC<{ title: string; children: React.ReactNode; id?: string }> = ({ title, children, id }) => (
    <section id={id} className="space-y-3">
        <h2 className="text-lg font-semibold text-white pl-3 border-l-4 border-blue-500">{title}</h2>
        {children}
    </section>
);

const InfoTable: React.FC<{ headers: [string, string]; rows: [string, string][] }> = ({ headers, rows }) => (
    <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/50">
        <table className="w-full text-left text-sm">
            <thead className="bg-slate-800/50 text-slate-300">
                <tr>
                    <th className="px-5 py-3 font-medium border-b border-slate-800">{headers[0]}</th>
                    <th className="px-5 py-3 font-medium border-b border-slate-800">{headers[1]}</th>
                </tr>
            </thead>
            <tbody className="text-slate-400">
                {rows.map(([label, purpose]) => (
                    <tr key={label}>
                        <td className="px-5 py-3 border-b border-slate-800/50 align-top">{label}</td>
                        <td className="px-5 py-3 border-b border-slate-800/50 align-top">{purpose}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    </div>
);

const GuestAnalyticsDeletion: React.FC<{ isKorean: boolean }> = ({ isKorean }) => {
    const [hasData, setHasData] = useState(() => hasGuestSearchAnalytics());
    const [isDeleting, setIsDeleting] = useState(false);
    const [message, setMessage] = useState<string | null>(null);

    const handleDelete = async () => {
        setIsDeleting(true);
        setMessage(null);
        const deleted = await deleteGuestSearchAnalytics();
        setIsDeleting(false);
        if (deleted) {
            setHasData(false);
            setMessage(isKorean ? '이 브라우저의 게스트 검색 분석 데이터를 삭제했습니다.' : 'Guest search analytics for this browser were deleted.');
        } else {
            setMessage(isKorean ? '삭제하지 못했습니다. 연결 상태를 확인한 뒤 다시 시도해 주세요.' : 'Deletion failed. Check your connection and try again.');
        }
    };

    return (
        <section className="mt-10 space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-5">
            <h2 className="text-lg font-semibold text-white">
                {isKorean ? '게스트 검색 분석 데이터 삭제' : 'Delete Guest Search Analytics'}
            </h2>
            <p className="text-sm leading-6 text-slate-400">
                {isKorean
                    ? '로그인하지 않고 검색했다면 이 브라우저가 보관한 무작위 삭제 토큰으로 원문 이벤트와 행동을 즉시 삭제할 수 있습니다.'
                    : 'If you searched without signing in, the random deletion token held by this browser can immediately delete the raw events and actions.'}
            </p>
            <button
                type="button"
                disabled={!hasData || isDeleting}
                onClick={() => void handleDelete()}
                className="inline-flex h-10 items-center gap-2 rounded-lg border border-red-900/60 bg-red-950/30 px-4 text-sm font-medium text-red-300 hover:bg-red-950/60 disabled:cursor-not-allowed disabled:opacity-50"
            >
                {isDeleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                {hasData
                    ? (isKorean ? '이 브라우저의 게스트 데이터 삭제' : 'Delete this browser’s guest data')
                    : (isKorean ? '삭제할 게스트 데이터 없음' : 'No guest data to delete')}
            </button>
            {message && <p className="text-xs text-slate-300" aria-live="polite">{message}</p>}
        </section>
    );
};

const KoreanPolicy: React.FC = () => (
    <div className="space-y-10 prose prose-invert max-w-none">
        <Section title="1. 개요">
            <p className="text-slate-400 text-[15px] leading-relaxed">
                BurilLab은 연구실 시약, 보관 위치, 폐기 기록을 관리하기 위한 서비스입니다. 이 방침은 BurilLab이
                서비스 제공을 위해 어떤 정보를 수집하고 어떻게 사용, 보관, 삭제하는지 설명합니다.
            </p>
        </Section>

        <Section title="2. 수집하는 정보">
            <p className="text-slate-400 text-[15px] leading-relaxed">
                BurilLab은 서비스 제공에 필요한 최소한의 정보를 수집합니다.
            </p>
            <InfoTable
                headers={['수집 항목', '이용 목적']}
                rows={[
                    ['이메일 주소, 계정 식별자', '회원가입, 로그인, 계정 관리, 고객 지원'],
                    ['비밀번호', 'Supabase 인증 시스템에서 해시 처리되며 원문은 BurilLab이 보관하지 않음'],
                    ['연구실, 멤버, 닉네임, 권한 정보', '공동 연구실 관리와 접근 권한 확인'],
                    ['연구실 관리 기록: 멤버 가입·역할 변경·제외·나가기(대상 계정 식별자와 역할만), 안전센터 연결 상태·공개 범위, 폐액통 현장 설정에서 바뀐 항목 이름', '연구실 안전·관리 기록 유지. 멤버 관련 기록은 그 연구실 관리자만, 센터 연결·현장 설정 기록은 연구실 멤버 모두 볼 수 있음'],
                    ['시약, 시약장, 보관 위치, 최종 폐액 배치·구성품·처리 기록, 활동 로그', '시약 재고 관리, 보관 이력 확인, 안전 기록 유지와 검색→최종 배치 연결 분석'],
                    ['실제 제출한 정제 검색어, 검색 유형·채널, 결과 수·상태·지연시간, 최종 매칭 식별자', '검색 수요·결과 없음·기술 오류와 검색 품질 분석. 입력 중 키 입력은 수집하지 않음'],
                    ['결과 열람·선택, 10분 내 재검색, 스캔 수정, 배치 추가 행동', '혼동 원인과 검색→배치 전환 분석, 검색 별칭 개선 후보 생성'],
                    ['AI 분석 요청 내용, 스캔한 라벨 이미지', '라벨 인식과 사용자가 요청한 AI 분석 기능 제공'],
                    ['음성 질문 오디오와 전사 결과', '음성 비서 기능 제공. 음성 기능이 활성화된 경우에만 처리'],
                    ['에이전트 모드에 입력한 문장', '문장을 요청 종류와 조건으로 해석해 기능 제공. 에이전트 모드가 활성화된 경우에만 처리하며, 폐기·혼합 관련 표현이 감지된 문장은 AI로 보내지 않고 기기에서 정해진 규칙으로 처리(그 문장에 적힌 성분 이름만 일반 검색과 같은 물질 정보 조회에 사용)'],
                    ['에이전트 모드 이용 기록: 처리 경로(AI 해석·정해진 규칙), 요청 종류, 결과 상태와 사유, 응답 시간, 언어. 찾는 시약이 기록에 없거나 지원하지 않는 요청처럼 에이전트가 처리하지 못한 요청은 입력한 문장도 저장(이메일·URL·전화번호·토큰 형태를 가리고 300자까지)', '에이전트 모드 개선을 위한 내부 집계. 처리한 요청의 문장은 저장하지 않음'],
                    ['피드백 내용, 선택 입력한 연락처, 사용자 에이전트, 보낸 화면, 연구실 공간에서 보낸 경우 그 연구실', '버그 제보와 개선 요청 처리'],
                    ['언어, 화면 테마, 안전 안내 확인 여부 등 기기 저장 설정', '기기 내 사용 환경 유지(이 기기의 브라우저·앱 저장소에 보관)'],
                    ['온보딩 진행 기록: 안내 단계, 표시·완료·건너뜀·다시 보기 여부, 화면, 웹·앱 구분, 폐액 배치에 담은 시약 수·완료한 단계 수·앱 언어, 온보딩 검색 단계의 검색어 글자 수(검색어 원문은 저장하지 않음)', '기기를 바꿔도 온보딩 진행 상태 유지, 온보딩 개선을 위한 내부 집계'],
                    ['보관 경고 무시 기록: 함께 두면 위험하다는 경고가 있는 칸에 시약을 배치했을 때의 경고 규칙·심각도, 시약장·선반, 두 시약의 이름·CAS 번호', '보관 안전 안내 개선을 위한 내부 집계'],
                    ['AI 폐기 안내 열람 기록: 조회한 시약의 이름·CAS 번호·분자식·분류, 함께 조회한 시약, 같은 안내 요청을 묶기 위한 해시값(요청 내용 자체는 저장하지 않음), 안내 결과 상태와 규칙 버전', '폐기 안내 개선을 위한 내부 집계'],
                    ['구매 의도 기록: 시약 등록·수정·시약장 배치 때 입력한 브랜드, 제품명·제품번호, 수량, 용량, CAS 번호와 입력 방식(직접 입력·카탈로그·스캔 등), 보관 유형', '시약 수요 파악 등 서비스 개선을 위한 내부 집계. 외부에 제공하지 않음'],
                ]}
            />
        </Section>

        <Section title="3. 정보의 이용">
            <ul className="list-disc pl-5 text-slate-400 space-y-2 text-[15px]">
                <li>사용자 인증, 계정 유지, 연구실 접근 권한 확인</li>
                <li>시약 검색, 재고 관리, 시약장 사진 업로드, 폐기 기록 관리</li>
                <li>AI 라벨 인식, OCR, 음성 비서, 에이전트 모드 등 사용자가 요청한 기능 제공</li>
                <li>제출 검색의 수요·혼동 원인, 검색→최종 배치 전환, 배치 데이터 완성도 분석</li>
                <li>검색 별칭·자동완성·스캔 교정, 교육 우선순위와 안전규칙 검토 후보 개선</li>
                <li>온보딩 단계별 완료·건너뜀, 보관 경고 무시, AI 폐기 안내 열람, 구매 의도, 에이전트 모드 이용 기록의 내부 집계를 통한 온보딩·안전 안내·서비스 개선</li>
                <li>보안, 오류 분석, 분석 수집 오류율 감시, API 남용 방지, 서비스 품질 개선</li>
            </ul>
        </Section>

        <Section title="4. 필수 검색·배치 분석">
            <ul className="list-disc pl-5 text-slate-400 space-y-2 text-[15px]">
                <li>검색 분석은 실제 검색 제출 시 필수로 적용되며, 분석 전송 실패가 검색 자체를 막지는 않습니다.</li>
                <li>검색어는 NFKC 정규화, 제어문자 제거, 200자 제한을 거치고 이메일·URL·전화번호·토큰 형태를 마스킹합니다. 유효한 CAS 번호는 시약 식별을 위해 보존합니다.</li>
                <li>게스트에게는 무작위 주체 ID와 브라우저에만 보관되는 삭제 토큰을 사용합니다. 검색 분석 목적으로 IP 주소, 브라우저 지문, 사용자 에이전트를 저장하지 않습니다.</li>
                <li>혼합 통계는 V2 최종 기록 중 무효가 아니며 사용자가 이미 혼합됨으로 확인한 배치만 사용합니다. 혼합 빈도만으로 위험성을 확정하거나 안전규칙을 자동 변경하지 않습니다.</li>
                <li>현재와 과거 데이터는 내부 서비스 개선에만 사용합니다. 개인정보를 판매하지 않으며 외부 상품은 기관 약정·재식별 위험평가·법률 검토 전까지 코드 수준에서 비활성화되어 있습니다.</li>
            </ul>
        </Section>

        <Section title="5. 앱 이용 기록">
            <ul className="list-disc pl-5 text-slate-400 space-y-2 text-[15px]">
                <li>온보딩 진행, 보관 경고 무시, AI 폐기 안내 열람, 구매 의도 기록은 로그인한 상태에서만 서버(Supabase)에 저장합니다. 게스트로 사용할 때는 저장하지 않습니다.</li>
                <li>각 기록에는 계정, 기록 당시 선택한 연구실(있는 경우), 기록 시각이 함께 저장됩니다.</li>
                <li>다른 사용자는 온보딩 진행 기록을 볼 수 없습니다. 연구실에 연결된 보관 경고 무시·AI 폐기 안내 열람·구매 의도 기록은 같은 연구실 멤버도 볼 수 있으며, 연구실을 나가도 기록의 연구실 연결은 그대로 남습니다.</li>
                <li>에이전트 모드는 로그인해야 쓸 수 있으며, 이용 기록은 요청이 끝날 때 한 건씩 저장합니다. 다른 사용자와 같은 연구실 멤버는 이 기록을 볼 수 없습니다. 입력한 문장은 에이전트가 처리하지 못한 요청에 한해 저장하고, 처리한 요청은 문장 없이 요청 종류와 결과 상태만 남깁니다. 에이전트가 기록을 제안한 경우에는 제안을 보여 준 사실과 사용자가 확인해 저장한 사실을 각각 남기며, 저장된 내용 자체는 이 기록에 넣지 않습니다.</li>
                <li>이전 버전의 앱은 온보딩 검색 단계의 검색어 원문도 함께 저장했습니다. 그때 저장된 기록에는 원문이 남아 있을 수 있으며, 회원 탈퇴 시 함께 삭제됩니다.</li>
                <li>이전 버전의 앱은 AI 폐기 안내 열람 기록에 안내 요청 내용(폐액 배치의 농도·부피·pH·혼합 상태, 적용된 연구실 폐액 규정의 보관 위치·담당 연락처 등)도 함께 저장했습니다. 그때 저장된 기록에는 이 내용이 남아 있을 수 있으며, 회원 탈퇴 시 함께 삭제됩니다.</li>
                <li>이 기록은 위 표에 적은 목적에만 사용합니다. 외부에 제공하거나 판매하지 않으며, 광고나 다른 앱·웹사이트 추적에 사용하지 않습니다.</li>
                <li>앱 안에서 이 기록만 따로 끄는 설정은 없습니다. 처리 중지를 원하면 아래 문의처로 요청해 주세요.</li>
            </ul>
        </Section>

        <Section title="6. 제3자 처리 서비스">
            <p className="text-slate-400 text-[15px] leading-relaxed">
                BurilLab은 개인정보를 판매하지 않습니다. 다만 서비스 운영을 위해 다음 제공자를 사용할 수 있습니다.
            </p>
            <ul className="list-disc pl-5 text-slate-400 space-y-2 text-[15px]">
                <li>Supabase: 인증, 데이터베이스, 파일 저장소</li>
                <li>Cloudflare Pages Functions: 서버 API 실행과 요청 처리</li>
                <li>OpenAI API: 라벨 이미지 분석, 구조화된 분류·폐기 안내, 음성 전사 및 음성 응답 생성, 에이전트 모드에 입력한 문장의 해석(연구실 재고·기록은 보내지 않음). 구조화된 Responses 요청은 응답 저장을 비활성화하며, 안전 식별자는 서버에서 HMAC으로 가명 처리합니다.</li>
                <li>Upstash Redis: API 요청 제한과 남용 방지</li>
            </ul>
        </Section>

        <Section title="7. 보관 및 삭제">
            <ul className="list-disc pl-5 text-slate-400 space-y-2 text-[15px]">
                <li>계정 정보와 연구실 데이터는 계정 또는 연구실이 유지되는 동안 보관됩니다.</li>
                <li>온보딩 진행, 보관 경고 무시, AI 폐기 안내 열람, 구매 의도, 에이전트 모드 이용 기록은 별도 자동 삭제 기간 없이 계정이 유지되는 동안 보관하며, 회원 탈퇴 시 모두 삭제합니다. 연구실이 삭제되면 연구실 연결만 지우고 기록은 계정에 남습니다.</li>
                <li>게스트 원문 검색 이벤트와 행동은 수집 후 90일에 자동 삭제되며, 이 브라우저의 삭제 토큰으로 그 전에 직접 삭제할 수 있습니다.</li>
                <li>로그인 사용자의 원문 검색 분석은 계정 유지 중 보관합니다. 최근 검색 기록 삭제 또는 회원 탈퇴 시 연결된 원문·가명 이벤트·행동을 함께 삭제합니다.</li>
                <li>삭제된 검색 이벤트를 참조한 최종 배치 구성품은 배치 기록을 유지하되 검색 연결만 제거합니다.</li>
                <li>개별 삭제 전에 최소 공개 임계치를 충족해 비가역 월간 통계로 확정된 집계만 개인 삭제 이후에도 유지될 수 있습니다.</li>
                <li>회원 탈퇴 시 개인 식별 정보와 개인 피드백 식별자(보낸 연구실 연결 포함)는 삭제 또는 익명화됩니다.</li>
                <li>다른 멤버가 함께 사용하는 연구실 시약장, 재고, 안전 기록은 협업 연속성을 위해 유지될 수 있으며 사용자 식별자는 제거됩니다.</li>
                <li>법령상 보관이 필요한 정보가 있다면 해당 기간 동안만 보관한 뒤 삭제합니다.</li>
            </ul>
        </Section>

        <Section title="8. 쿠키 및 자동 수집 장치">
            <ul className="list-disc pl-5 text-slate-400 space-y-2 text-[15px]">
                <li>BurilLab은 쿠키를 설정하지 않으며, 광고·리타기팅·사이트 간 추적을 위한 쿠키, 광고 SDK, 외부 분석 도구를 사용하지 않습니다.</li>
                <li>로그인 세션, 언어·테마 등 사용 환경 설정, 게스트 검색 분석용 무작위 ID와 삭제 토큰, 오프라인 사용을 위한 캐시는 이 기기의 브라우저·앱 저장소(localStorage, sessionStorage, 캐시)에 보관합니다. 자세한 항목은{' '}
                    <a href="/cookies" className="text-blue-400 hover:text-blue-300 hover:underline">쿠키 및 저장소 안내</a>에서 확인할 수 있습니다.</li>
                <li>거부 방법: 브라우저 설정의 사이트 데이터 삭제 메뉴(앱은 앱 데이터 삭제 또는 재설치)로 저장된 정보를 지울 수 있습니다. 지우면 로그아웃되고 설정이 초기화되며, 저장소를 차단하면 로그인 등 일부 기능을 사용할 수 없습니다.</li>
                <li>추적·광고 목적의 쿠키나 도구를 도입하게 되면 사용 전에 이 방침을 갱신하고 선택할 수 있는 동의 절차를 마련합니다.</li>
            </ul>
        </Section>

        <Section title="9. 계정과 데이터 삭제 방법" id="delete-account">
            <p className="text-slate-400 text-[15px] leading-relaxed">
                사용자는 언제든지 앱 안에서 직접 계정 삭제를 요청할 수 있습니다.
            </p>
            <div className="bg-slate-900/50 border border-slate-800 rounded-xl p-5">
                <ol className="list-decimal pl-5 text-slate-400 space-y-1 text-sm">
                    <li>BurilLab에 로그인합니다.</li>
                    <li>설정 화면을 엽니다.</li>
                    <li>회원 탈퇴를 선택하고 확인 문구를 입력합니다.</li>
                    <li>삭제가 완료되면 계정 접근 권한과 개인 식별 데이터가 제거됩니다.</li>
                </ol>
            </div>
            <p className="text-slate-400 text-sm">
                앱에 접근할 수 없는 경우, 가입 이메일 주소와 함께{' '}
                <a href="mailto:gudwns999999@gmail.com" className="text-blue-400">gudwns999999@gmail.com</a>
                으로 삭제를 요청할 수 있습니다. 본인 확인 후 7일 이내 처리합니다.
            </p>
        </Section>

        <Section title="10. 사용자 권리와 문의">
            <p className="text-slate-400 text-[15px] leading-relaxed">
                개인정보 열람, 정정, 삭제, 처리 중지를 요청하려면 아래 연락처로 문의해 주세요.
            </p>
            <div className="bg-slate-900/50 border border-slate-800 rounded-xl p-6">
                <p className="text-slate-300 text-sm mb-2"><strong className="text-white">서비스:</strong> BurilLab</p>
                <p className="text-slate-300 text-sm m-0">
                    <strong className="text-white">이메일:</strong>{' '}
                    <a href="mailto:gudwns999999@gmail.com" className="text-blue-400 hover:text-blue-300 hover:underline">
                        gudwns999999@gmail.com
                    </a>
                </p>
            </div>
        </Section>
    </div>
);

const EnglishPolicy: React.FC = () => (
    <div className="space-y-10 prose prose-invert max-w-none">
        <Section title="1. Overview">
            <p className="text-slate-400 text-[15px] leading-relaxed">
                BurilLab is a service for managing laboratory reagents, storage locations, and disposal records.
                This policy explains what information BurilLab collects and how it is used, retained, and deleted.
            </p>
        </Section>

        <Section title="2. Information We Collect">
            <p className="text-slate-400 text-[15px] leading-relaxed">
                BurilLab collects the minimum information needed to provide the service.
            </p>
            <InfoTable
                headers={['Data', 'Purpose']}
                rows={[
                    ['Email address and account identifier', 'Sign-up, login, account management, and support'],
                    ['Password', 'Processed by Supabase authentication using hashing; BurilLab does not store the original password'],
                    ['Lab, member, nickname, and role information', 'Shared lab management and access control'],
                    ['Lab management records: member joins, role changes, removals, and departures (only the account identifier and role), safety center link status and shared data, and the names of changed waste container site settings', 'Keeping lab safety and management records. Member records are visible only to that lab’s admins; center link and site setting records are visible to all lab members'],
                    ['Reagent, cabinet, storage location, final waste batch, component, handling, and activity records', 'Inventory, storage history, safety records, and search-to-final-batch linkage analysis'],
                    ['Sanitized submitted query, query type/channel, result counts/status/latency, and final matched identifiers', 'Demand, no-result, technical-error, and search quality analysis; keystrokes are not collected'],
                    ['Result open/selection, search reformulation within 10 minutes, scan correction, and add-to-batch actions', 'Confusion causes, search-to-batch conversion, and search-alias improvement candidates'],
                    ['AI request content and scanned label images', 'Label recognition, OCR, and user-requested AI analysis features'],
                    ['Voice question audio and transcription results', 'Voice assistant features, only when voice features are enabled'],
                    ['Sentences typed in agent mode', 'Interpreting the sentence into a request type and its conditions to provide the feature. Processed only when agent mode is enabled; a sentence in which disposal or mixing wording is detected is not sent to AI and is handled on the device by fixed rules (only the component names written in it are used for the same substance lookup as the normal search)'],
                    ['Agent mode usage records: how the request was handled (AI interpretation or fixed rules), request type, result status and reason, response time, and language. For requests the agent could not handle, such as a reagent that is not in the records or an unsupported request, the typed sentence is stored as well (email, URL, phone-number, and token patterns masked, up to 300 characters)', 'Internal aggregates to improve agent mode. The sentence of a handled request is not stored'],
                    ['Feedback message, optional contact, user agent, the screen it was sent from, and the lab when sent from a lab space', 'Bug reports and improvement requests'],
                    ['Language, theme, safety-notice acknowledgement, and other settings stored on the device', 'Keeping user preferences on the device (kept in this device’s browser or app storage)'],
                    ['Onboarding progress records: guide step, whether it was shown, completed, skipped, or replayed, screen, web or app, number of reagents in the waste batch, number of completed steps, app language, and the character count of the onboarding search (the search text itself is not stored)', 'Keeping onboarding progress across devices and internal aggregates to improve onboarding'],
                    ['Ignored storage warning records: when a reagent is placed in a slot with an incompatible-storage warning, the warning rule and severity, cabinet and shelf, and both reagents’ names and CAS numbers', 'Internal aggregates to improve storage safety guidance'],
                    ['AI disposal guide view records: names, CAS numbers, molecular formulas, and categories of the reagents looked up, reagents looked up together, a hash that groups identical guide requests (the request itself is not stored), guide result status, and rule version', 'Internal aggregates to improve disposal guidance'],
                    ['Purchase intent records: brand, product name and number, quantity, capacity, CAS number and how it was entered (typed, catalog, scan, etc.), and storage type entered when registering, editing, or placing a reagent', 'Internal aggregates for service improvement, such as understanding reagent demand; not provided to third parties'],
                ]}
            />
        </Section>

        <Section title="3. How We Use Information">
            <ul className="list-disc pl-5 text-slate-400 space-y-2 text-[15px]">
                <li>Authenticate users and manage lab access permissions</li>
                <li>Provide reagent search, inventory management, cabinet photo upload, and disposal records</li>
                <li>Process user-requested AI label recognition, OCR, voice assistant, and agent mode features</li>
                <li>Analyze submitted-query demand, confusion causes, search-to-final-batch conversion, and batch data completeness</li>
                <li>Improve aliases, autocomplete, scan correction, training priorities, and human-reviewed safety candidates</li>
                <li>Improve onboarding, safety guidance, and the service through internal aggregates of onboarding completion and skips, ignored storage warnings, AI disposal guide views, purchase intent, and agent mode usage records</li>
                <li>Improve service quality, monitor analytics ingestion errors, protect security, and prevent API abuse</li>
            </ul>
        </Section>

        <Section title="4. Required Search and Batch Analytics">
            <ul className="list-disc pl-5 text-slate-400 space-y-2 text-[15px]">
                <li>Analytics are required when a search is actually submitted. A failed analytics request does not block the search itself.</li>
                <li>Queries undergo NFKC normalization, control-character removal, a 200-character limit, and masking for email, URL, phone-number, and token patterns. Valid CAS numbers are retained for reagent identification.</li>
                <li>Guests use a random subject ID and a deletion token held only in the browser. BurilLab does not store IP addresses, browser fingerprints, or user agents for search analytics.</li>
                <li>Mixture statistics use only non-void V2 final records confirmed as already mixed. Frequency alone does not establish danger or automatically change a safety rule.</li>
                <li>Current and historical data are for internal service improvement only. BurilLab does not sell personal information, and external products remain disabled in code until institutional agreements, re-identification risk assessment, and legal review are complete.</li>
            </ul>
        </Section>

        <Section title="5. App Usage Records">
            <ul className="list-disc pl-5 text-slate-400 space-y-2 text-[15px]">
                <li>Onboarding progress, ignored storage warning, AI disposal guide view, and purchase intent records are stored on the server (Supabase) only while you are signed in. They are not stored when you use the app as a guest.</li>
                <li>Each record is stored with your account, the lab selected at the time (if any), and the time of the record.</li>
                <li>Other users cannot view your onboarding progress records. Ignored storage warning, AI disposal guide view, and purchase intent records linked to a lab can also be viewed by members of that lab, and the lab link stays on these records even after you leave the lab.</li>
                <li>Agent mode requires signing in, and one usage record is stored when each request ends. Other users, including members of the same lab, cannot view these records. The typed sentence is stored only for requests the agent could not handle; a handled request leaves only its request type and result status, without the sentence. When the agent proposes recording something, the fact that the proposal was shown and the fact that you confirmed it are each recorded; what was saved is not put in these records.</li>
                <li>Earlier versions of the app also stored the raw text of the onboarding search. Records saved then may still contain that text, and they are deleted when the account is deleted.</li>
                <li>Earlier versions of the app also stored the guide request (waste batch concentrations, volumes, pH, and mixing state, plus the storage location, contact, and other details of the lab waste policy applied) in AI disposal guide view records. Records saved then may still contain these details, and they are deleted when the account is deleted.</li>
                <li>These records are used only for the purposes listed in the table above. They are not provided to third parties or sold, and are not used for advertising or for tracking you across other apps or websites.</li>
                <li>The app has no separate setting to turn off only these records. To request that processing stop, contact us below.</li>
            </ul>
        </Section>

        <Section title="6. Service Providers">
            <p className="text-slate-400 text-[15px] leading-relaxed">
                BurilLab does not sell personal information. The following providers may process information to operate the service.
            </p>
            <ul className="list-disc pl-5 text-slate-400 space-y-2 text-[15px]">
                <li>Supabase: authentication, database, and file storage</li>
                <li>Cloudflare Pages Functions: server API execution and request handling</li>
                <li>OpenAI API: label-image analysis, structured classification and disposal guidance, speech transcription, spoken responses, and interpreting sentences typed in agent mode (lab inventory and records are not sent). Structured Responses requests disable response storage and pseudonymize safety identifiers server-side with HMAC.</li>
                <li>Upstash Redis: API rate limiting and abuse prevention</li>
            </ul>
        </Section>

        <Section title="7. Retention and Deletion">
            <ul className="list-disc pl-5 text-slate-400 space-y-2 text-[15px]">
                <li>Account and lab data are retained while the account or lab remains active.</li>
                <li>Onboarding progress, ignored storage warning, AI disposal guide view, purchase intent, and agent mode usage records have no separate automatic deletion period. They are retained while the account is active and are all deleted when the account is deleted. If a lab is deleted, only the lab link is removed and the records stay with the account.</li>
                <li>Raw guest search events and actions are automatically deleted after 90 days and can be deleted earlier with the deletion token held by this browser.</li>
                <li>Authenticated raw search analytics are retained while the account is active. Deleting recent-search history or the account also deletes linked raw and pseudonymous events and actions.</li>
                <li>If a deleted search event was linked to a final batch component, the batch remains but the search link is removed.</li>
                <li>Only irreversible monthly aggregates that met minimum release thresholds before an individual deletion may remain afterward.</li>
                <li>When an account is deleted, personally identifying account and feedback data (including the lab it was sent from) are deleted or anonymized.</li>
                <li>Shared lab cabinets, inventory, and safety records may remain available to other lab members, with the deleted user attribution removed.</li>
                <li>Information that must be retained by law is kept only for the required period and then deleted.</li>
            </ul>
        </Section>

        <Section title="8. Cookies and Automatic Collection">
            <ul className="list-disc pl-5 text-slate-400 space-y-2 text-[15px]">
                <li>BurilLab does not set cookies and does not use cookies, advertising SDKs, or third-party analytics tools for advertising, retargeting, or cross-site tracking.</li>
                <li>The sign-in session, preferences such as language and theme, the random ID and deletion token for guest search analytics, and the cache for offline use are kept in this device’s browser or app storage (localStorage, sessionStorage, and cache). See{' '}
                    <a href="/cookies" className="text-blue-400 hover:text-blue-300 hover:underline">Cookies &amp; Storage</a> for details.</li>
                <li>How to refuse: clear the stored data from your browser’s site data settings (in the app, clear the app data or reinstall). Clearing it signs you out and resets your preferences, and blocking storage stops sign-in and some other features from working.</li>
                <li>If tracking or advertising cookies or tools are ever introduced, this policy will be updated and an opt-in choice provided before they are used.</li>
            </ul>
        </Section>

        <Section title="9. How to Delete Your Account and Data" id="delete-account-en">
            <p className="text-slate-400 text-[15px] leading-relaxed">
                You can request account deletion directly in the app at any time.
            </p>
            <div className="bg-slate-900/50 border border-slate-800 rounded-xl p-5">
                <ol className="list-decimal pl-5 text-slate-400 space-y-1 text-sm">
                    <li>Log in to BurilLab.</li>
                    <li>Open Settings.</li>
                    <li>Select Delete Account and enter the confirmation phrase.</li>
                    <li>After deletion, account access and personal identifiers are removed.</li>
                </ol>
            </div>
            <p className="text-slate-400 text-sm">
                If you cannot access the app, email{' '}
                <a href="mailto:gudwns999999@gmail.com" className="text-blue-400">gudwns999999@gmail.com</a>
                {' '}with your registered email address. We will process verified requests within 7 days.
            </p>
        </Section>

        <Section title="10. Your Rights and Contact">
            <p className="text-slate-400 text-[15px] leading-relaxed">
                To request access, correction, deletion, or restriction of your personal information, contact us below.
            </p>
            <div className="bg-slate-900/50 border border-slate-800 rounded-xl p-6">
                <p className="text-slate-300 text-sm mb-2"><strong className="text-white">Service:</strong> BurilLab</p>
                <p className="text-slate-300 text-sm m-0">
                    <strong className="text-white">Email:</strong>{' '}
                    <a href="mailto:gudwns999999@gmail.com" className="text-blue-400 hover:text-blue-300 hover:underline">
                        gudwns999999@gmail.com
                    </a>
                </p>
            </div>
        </Section>
    </div>
);
