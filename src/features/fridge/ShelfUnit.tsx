import { initialPlacementScale } from '../../utils/cabinetPlacementValidation';
import { getItemDepthPct, getItemVisualWidthPct } from '../../utils/reagentPlacementMetrics';
/* eslint-disable @typescript-eslint/no-explicit-any */
import React, { useRef, useState } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import type { ShelfData } from '../../types/fridge';
import { useFridgeStore } from '../../store/fridgeStore';
import { ReagentItem, ItemGeometry, CONTAINER_BASE_WIDTHS } from './ReagentItem';
import { Divider } from './Divider';
import { checkShelfCompatibility, type StorageCompatMark } from '../../utils/storageCompatibilityChecker';
import { Html } from '@react-three/drei';
import { useTranslation } from 'react-i18next';

interface ShelfUnitProps {
    shelf: ShelfData;
    position: [number, number, number];
    shelfWidth: number;
    shelfDepth: number;
    cellHeight: number;
    onShelfFocus?: (shelfLocalY: number) => void;
    shelfHeight?: number;
    /** PLACE 모드에서 비선택 선반 시각적 비활성화 */
    isDimmed?: boolean;
    isDarkMode?: boolean;
    compatMarks?: Map<string, StorageCompatMark>;
}

const DEFAULT_SHELF_HEIGHT = 0.2;

export const ShelfUnit: React.FC<ShelfUnitProps> = ({
    shelf,
    position,
    shelfWidth,
    shelfDepth,
    cellHeight,
    onShelfFocus,
    shelfHeight = DEFAULT_SHELF_HEIGHT,
    isDimmed = false,
    isDarkMode = false,
    compatMarks,
}) => {
    const { t } = useTranslation();
    const draggedTemplate = useFridgeStore((state) => state.draggedTemplate);
    const draggedItem = useFridgeStore((state) => state.draggedItem);
    const shelves = useFridgeStore((state) => state.shelves);
    const moveReagent = useFridgeStore((state) => state.moveReagent);
    const setDraggedTemplate = useFridgeStore((state) => state.setDraggedTemplate);
    const setDraggedItem = useFridgeStore((state) => state.setDraggedItem);
    const setPendingPlacement = useFridgeStore((state) => state.setPendingPlacement);
    const [ghostPos, setGhostPos] = useState<number | null>(null);
    const [ghostDepthPos, setGhostDepthPos] = useState<number>(50);
    const [ghostScale, setGhostScale] = useState<number | null>(1);
    const [warning, setWarning] = useState<string | null>(null);

    // 드래그(회전) vs 클릭 구분을 위한 pointerdown 좌표 추적
    const pointerDownPos = useRef<{ x: number; y: number } | null>(null);
    const CLICK_THRESHOLD = 5; // px 이내면 클릭, 초과하면 드래그

    const draggedPlacement = draggedItem
        ? shelves.flatMap(s => s.items).find(i => i.id === draggedItem.id)
        : null;
    const isPlacedItemDrag = !!draggedItem && !!draggedPlacement;

    const getPlacementCandidate = (e: ThreeEvent<PointerEvent>) => {
        const dragWidth = draggedTemplate?.width ?? draggedPlacement?.width;
        if (useFridgeStore.getState().mode !== 'PLACE' || (!draggedTemplate && !isPlacedItemDrag)) return;
        if (!dragWidth) return null;

        const localX = e.point.x - position[0];
        const localZ = e.point.z - position[2];
        let pct = ((localX + shelfWidth / 2) / shelfWidth) * 100;
        pct = pct - dragWidth / 2;
        if (pct < 0) pct = 0;
        if (pct + dragWidth > 100) pct = 100 - dragWidth;

        const depthPct = ((localZ + shelfDepth / 2) / shelfDepth) * 100;
        const template = draggedTemplate?.type ?? draggedPlacement!.template;
        const halfX = getItemVisualWidthPct(template, dragWidth, shelfWidth) / 2;
        const halfZ = getItemDepthPct(template, dragWidth, shelfDepth) / 2;
        pct = Math.max(0, 1 + halfX - dragWidth / 2, Math.min(pct, 100 - dragWidth, 99 - halfX - dragWidth / 2));
        const depthClamped = Math.max(1 + halfZ, Math.min(99 - halfZ, depthPct));

        return {
            position: pct,
            depthPosition: depthClamped,
            dragWidth,
        };
    };

    const placementScale = (position: number, width: number, depth: number) =>
        initialPlacementScale(position, width, !!draggedTemplate, (left, candidateWidth) =>
            useFridgeStore.getState().checkCollision(shelf.id, left, candidateWidth, depth,
                draggedTemplate?.type ?? draggedPlacement?.template, draggedItem?.id));

    const updatePlacementPreview = (pct: number, depthPosition: number, dragWidth: number) => {
        setGhostPos(pct);
        setGhostDepthPos(depthPosition);
        setGhostScale(placementScale(pct, dragWidth, depthPosition));

        // 모바일에서는 hover가 없으므로 탭한 지점을 즉시 프리뷰로 보여줍니다.
        // 새 용기 템플릿에는 용기 이름뿐이라 판정할 시약 정보가 없다. 이미 배치된 시약을
        // 옮길 때는 실제 이름·CAS·H코드로 같은 칸의 보관 호환성을 미리 확인한다.
        if (isPlacedItemDrag && draggedPlacement) {
            const candidate = { ...draggedPlacement, shelfId: shelf.id, position: pct, depthPosition };
            const others = shelf.items.filter(item => item.id !== draggedPlacement.id);
            const conflict = checkShelfCompatibility([...others, candidate], shelf.dividers)
                .find(warning => warning.itemIds.includes(draggedPlacement.id));
            setWarning(conflict ? t(conflict.messageKey) : null);
        } else {
            setWarning(null);
        }
    };

    const handlePointerMove = (e: ThreeEvent<PointerEvent>) => {
        const candidate = getPlacementCandidate(e);
        if (!candidate) return;
        e.stopPropagation();
        updatePlacementPreview(candidate.position, candidate.depthPosition, candidate.dragWidth);
    };

    const handlePointerLeave = () => {
        setGhostPos(null);
        setWarning(null);
        document.body.style.cursor = 'default';
    };

    const handlePointerEnter = () => {
        if (!draggedTemplate && !draggedItem) document.body.style.cursor = 'pointer';
    };

    const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
        pointerDownPos.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
        if ((draggedTemplate || isPlacedItemDrag) && e.nativeEvent.pointerType !== 'mouse') {
            const candidate = getPlacementCandidate(e);
            if (!candidate) return;
            e.stopPropagation();
            updatePlacementPreview(candidate.position, candidate.depthPosition, candidate.dragWidth);
        }
    };

    const handlePointerUp = (e: ThreeEvent<PointerEvent>) => {
        const down = pointerDownPos.current;
        pointerDownPos.current = null;

        // 드래그(회전) 후 pointerup인 경우 → 클릭으로 처리하지 않음
        const isDrag = !down || Math.hypot(
            e.nativeEvent.clientX - down.x,
            e.nativeEvent.clientY - down.y
        ) > CLICK_THRESHOLD;
        const isTouchLikePointer = e.nativeEvent.pointerType !== 'mouse';
        const tapPlacementCandidate = !isDrag && isTouchLikePointer ? getPlacementCandidate(e) : null;
        const nextGhostPos = ghostPos ?? tapPlacementCandidate?.position ?? null;
        const nextGhostDepthPos = ghostPos === null
            ? (tapPlacementCandidate?.depthPosition ?? ghostDepthPos)
            : ghostDepthPos;

        if (!draggedTemplate && !draggedItem) {
            if (isDrag) return;
            e.stopPropagation();
            onShelfFocus?.(position[1]);
            return;
        }

        // 시약 선택 상태에서도, 호버 없이 선반만 클릭한 경우 포커스 처리
        if (nextGhostPos === null) {
            if (isDrag) return;
            e.stopPropagation();
            onShelfFocus?.(position[1]);
            return;
        }
        e.stopPropagation();

        if (useFridgeStore.getState().mode !== 'PLACE') return;
        const initialScale = placementScale(nextGhostPos, draggedTemplate?.width ?? draggedPlacement?.width ?? 0, nextGhostDepthPos);
        if (!initialScale) return;
        if (isPlacedItemDrag && draggedItem) {
            if (!moveReagent(draggedItem.id, shelf.id, nextGhostPos, nextGhostDepthPos)) return;
            // 시약 이동 후 자동 저장 트리거
            void useFridgeStore.getState().saveCabinet().catch((error) => {
                console.error('Failed to save dragged cabinet item:', error);
            });
            setDraggedItem(null);
            setGhostPos(null);
            document.body.style.cursor = 'default';
            return;
        }

        if (!draggedTemplate) return;

        // 모바일: 합성 클릭(ghost click) 방지 — 터치 후 발생하는 의도치 않은 클릭 차단
        if (e.nativeEvent.pointerType !== 'mouse') {
            e.nativeEvent.preventDefault();
        }

        const chem = draggedTemplate.chemicalData as any;

        // Instead of immediate placement, set pending placement to show the modal
        setPendingPlacement({
            initialScale,
            shelfId: shelf.id,
            position: nextGhostPos,
            depthPosition: nextGhostDepthPos,
            width: draggedTemplate.width,
            template: draggedTemplate.type,
            chemicalData: chem
        });

        setDraggedTemplate(null);
        setGhostPos(null);
        document.body.style.cursor = 'default';
    };

    const shelfColor = isDarkMode
        ? (ghostPos !== null ? '#334155' : '#263244')
        : (ghostPos !== null ? '#f8f6f3' : '#e8e6e1');
    const shelfOpacity = isDimmed ? 0.35 : 1;

    return (
        <group position={position}>
            {/* Shelf Base - Drop Target */}
            <mesh
                receiveShadow
                position={[0, -shelfHeight / 2, 0]}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerEnter={handlePointerEnter}
                onPointerLeave={handlePointerLeave}
                onPointerUp={handlePointerUp}
            >
                <boxGeometry args={[shelfWidth, shelfHeight, shelfDepth]} />
                <meshStandardMaterial key={isDimmed ? 'dimmed' : 'normal'} color={shelfColor} transparent opacity={shelfOpacity} depthWrite={!isDimmed} />
            </mesh>

            {/* Items */}
            {shelf.items.map((item) => (
                <ReagentItem
                    key={item.id}
                    item={item}
                    shelfWidth={shelfWidth}
                    shelfDepth={shelfDepth}
                    dimmed={isDimmed}
                    isDarkMode={isDarkMode}
                    compatMark={compatMarks?.get(item.id)}
                />
            ))}

            {/* Ghost Item - 새 시약 배치 또는 기존 시약 이동 */}
            {((draggedTemplate || isPlacedItemDrag) && ghostPos !== null) && (
                <group
                    position={[
                        ((ghostPos + (draggedTemplate?.width ?? draggedPlacement!.width) / 2) / 100) * shelfWidth - shelfWidth / 2,
                        0,
                        (ghostDepthPos / 100) * shelfDepth - shelfDepth / 2
                    ]}
                    onPointerUp={handlePointerUp}
                >
                    <ItemGeometry
                        type={draggedTemplate?.type ?? draggedPlacement!.template}
                        defaultColor={ghostScale ? (warning ? '#fbbf24' : '#4ade80') : '#ef4444'}
                        opacity={0.6}
                        scale={(ghostScale ?? 1) * (draggedTemplate?.width ?? draggedPlacement!.width) / (CONTAINER_BASE_WIDTHS[draggedTemplate?.type ?? draggedPlacement!.template] || 10)}
                    />
                    {(warning || ghostScale === null) && (
                        <Html position={[0, 1.5, 0]} center style={{ pointerEvents: 'none' }}>
                            <div className="w-48 rounded bg-red-600 px-2 py-1 text-center text-xs text-white shadow">
                                {ghostScale === null ? t('msc_fridge_no_space_overlap') : warning}
                            </div>
                        </Html>
                    )}
                </group>
            )}

            {/* Dividers */}
            {shelf.dividers.map((pos, index) => (
                <Divider
                    key={`${shelf.id}-div-${index}`}
                    position={pos}
                    shelfWidth={shelfWidth}
                    shelfDepth={shelfDepth}
                    height={cellHeight}
                    dimmed={isDimmed}
                    isDarkMode={isDarkMode}
                />
            ))}
        </group>
    );
};
