import { Beaker } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export function CabinetPreviewImage({ src }: { src?: string }) {
    const { t } = useTranslation();
    return (
        <div className="pointer-events-none absolute inset-0 flex select-none items-center justify-center bg-linear-to-br from-slate-50 to-slate-200 dark:from-slate-700 dark:to-slate-800">
            {src ? (
                <img
                    src={src}
                    alt={t('cabinet_layout_preview')}
                    draggable={false}
                    className="h-full w-full object-contain p-1.5 drop-shadow-[0_3px_3px_rgba(15,38,65,0.2)] lg:p-2.5"
                />
            ) : (
                <Beaker className="h-6 w-6 text-slate-300 dark:text-slate-500 lg:h-8 lg:w-8" aria-hidden="true" />
            )}
        </div>
    );
}
