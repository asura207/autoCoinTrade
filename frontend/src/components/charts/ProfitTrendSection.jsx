import React, { useState } from "react";
import ProfitLineChart from "./ProfitLineChart.jsx";
import DailyProfitBoard from "./DailyProfitBoard.jsx";

export default function ProfitTrendSection({
  chartSeries,
  dailySeries,
  periodLabel,
  statsPeriodTab,
  statsModeTab,
  onOpenTradeChart,
}) {
  const [selectedDateSignal, setSelectedDateSignal] = useState(null);

  const handleSelectChartPoint = (label) => {
    if (statsPeriodTab === "daily" && label) {
      setSelectedDateSignal({ date: label, seq: Date.now() });
    }
  };

  return (
    <div className="card">
      <h3 style={{ fontSize: "16px", fontWeight: 700, marginBottom: "14px" }}>
        {periodLabel} 차익 추이 선 그래프 (시작일: 2026.10.01)
      </h3>
      <ProfitLineChart
        series={chartSeries}
        periodLabel={periodLabel}
        selectedLabel={statsPeriodTab === "daily" ? selectedDateSignal?.date || null : null}
        onSelectPoint={statsPeriodTab === "daily" ? handleSelectChartPoint : null}
      />
      <DailyProfitBoard
        dailySeries={dailySeries}
        mode={statsModeTab}
        selectedDateSignal={selectedDateSignal}
        onOpenTradeChart={onOpenTradeChart}
      />
    </div>
  );
}

/**
 * [Antigravity-Doc] 월별 보유 자산 및 증감 추이 인터랙티브 차트 컴포넌트 (`MonthlyAssetGrowthChart`)
 * - 매달 1일 시점 평가자산 vs 현재/말일 시점 평가자산을 그룹 막대 SVG 그래프로 비교한다.
 * - 상단 월간 순증감률 뱃지, 호버 하이라이트, 수동 동기화 버튼 및 월별 변동 원장 테이블을 함께 표출한다.
 */
