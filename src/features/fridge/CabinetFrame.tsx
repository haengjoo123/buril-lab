import React, { useEffect, useMemo } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import { SHELF_BOTTOM_Y } from '../../utils/reagentPlacementMetrics';
import { cabinetSteel } from './cabinetSteel';
import { backingMap, type ShelfLayout } from './cabinetSurfaces';

interface CabinetFrameProps {
    width: number;
    depth: number;
    cabinetHeight: number;
    shelfLayout: ShelfLayout;
    /** PLACE 모드에서 선반 포커스 시 테두리·패널 전체 흐리게 */
    dimmed?: boolean;
    /** 탑뷰 모드 시 상판을 숨겨서 위에서 내려다볼 수 있게 함 */
    hideTop?: boolean;
    isDarkMode?: boolean;
}

// R3F dispatches events to *all* intersections unless the nearer surface stops them.
// OrbitControls listens on the canvas and still receives the native drag.
function stopAtWall(event: ThreeEvent<PointerEvent>) {
    event.stopPropagation();
}

// Bottle edits leave the shell and baked interior lighting untouched.
function sameFrame(a: CabinetFrameProps, b: CabinetFrameProps) {
    return a.width === b.width && a.depth === b.depth && a.cabinetHeight === b.cabinetHeight
        && a.dimmed === b.dimmed && a.hideTop === b.hideTop && a.isDarkMode === b.isDarkMode
        && a.shelfLayout.length === b.shelfLayout.length
        && a.shelfLayout.every((row, i) => row.clearance === b.shelfLayout[i].clearance);
}

export const CabinetFrame = React.memo(function CabinetFrame({
    width,
    depth,
    cabinetHeight,
    shelfLayout,
    dimmed = false,
    hideTop = false,
    isDarkMode = false,
}: CabinetFrameProps) {
    const body = useMemo(() => cabinetSteel(width, cabinetHeight, depth, isDarkMode, hideTop),
        [width, cabinetHeight, depth, isDarkMode, hideTop]);
    const backing = useMemo(() => backingMap(width, cabinetHeight, shelfLayout, isDarkMode),
        [width, cabinetHeight, shelfLayout, isDarkMode]);
    useEffect(() => () => body.dispose(), [body]);
    useEffect(() => () => backing.dispose(), [backing]);

    const block = dimmed ? undefined : stopAtWall;
    return (
        <mesh geometry={body} castShadow={!dimmed} receiveShadow
            onPointerDown={block} onPointerMove={block} onPointerUp={block}>
            <meshStandardMaterial key={String(dimmed)} vertexColors metalness={0.2} roughness={0.53}
                transparent={dimmed} opacity={dimmed ? 0.25 : 1} depthWrite={!dimmed} />
            {!dimmed && (
                <mesh position={[0, SHELF_BOTTOM_Y + cabinetHeight / 2, -depth / 2 + 0.004]}>
                    <planeGeometry args={[width, cabinetHeight]} />
                    <meshBasicMaterial map={backing} toneMapped={false} />
                </mesh>
            )}
        </mesh>
    );
}, sameFrame);
