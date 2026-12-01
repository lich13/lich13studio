import type { DiagnosisContext } from '@renderer/services/ErrorDiagnosisService'
import { diagnoseError } from '@renderer/services/ErrorDiagnosisService'
import type { SerializedError } from '@renderer/types/error'
import { CheckCircle } from 'lucide-react'
import React, { memo, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

const diagPanelStyle: React.CSSProperties = {
  border: '1px solid var(--color-primary-border-subtle)',
  background: 'var(--color-primary-bg-subtle)'
}

const stepBgStyle: React.CSSProperties = {
  background: 'var(--color-primary-bg-subtle)'
}

const AIDiagnosisSection = memo(
  ({ error, diagnosisContext }: { error?: SerializedError; diagnosisContext?: DiagnosisContext }) => {
    const { t, i18n } = useTranslation()
    const result = useMemo(
      () => (error ? diagnoseError(error, i18n.language, diagnosisContext) : null),
      [error, i18n.language, diagnosisContext]
    )

    if (!result) return null

    return (
      <div className="mt-4 rounded-lg p-3.5 px-4" style={diagPanelStyle}>
        <div
          className="mb-2.5 flex items-center gap-1.5 font-semibold text-sm"
          style={{ color: 'var(--color-primary)' }}>
          <CheckCircle size={14} />
          {t('error.diagnosis.ai_result')}
        </div>
        <div className="text-[13px] leading-[1.7]" style={{ color: 'var(--color-text-2)' }}>
          {result.explanation || result.summary}
        </div>
        {result.steps.length > 0 && (
          <div className="mt-2.5 flex flex-col gap-1.5">
            {result.steps.map((step, i) => (
              <div key={i} className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px]" style={stepBgStyle}>
                <span
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-bold text-[10px] text-white"
                  style={{ background: 'var(--color-primary)' }}>
                  {i + 1}
                </span>
                <span>{step.text}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }
)

export default AIDiagnosisSection
