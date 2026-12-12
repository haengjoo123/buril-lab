import { MODEL_BY_TYPE, type ReagentTemplateType } from '../../../utils/reagentModels';

interface Props {
    type: ReagentTemplateType;
    width: number;
    height: number;
}

// The surrounding button supplies the accessible name. All surfaces, including
// the spreadsheet, use the same render without creating another WebGL context.
function ReagentModelPreview({ type, width, height }: Props) {
    return <img src={MODEL_BY_TYPE[type].previewUrl} alt="" width={width} height={height}
        style={{ width, height }} draggable={false} decoding="async" className="object-contain" />;
}

export default ReagentModelPreview;
