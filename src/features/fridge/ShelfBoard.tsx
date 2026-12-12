import { memo, useEffect, useMemo } from 'react';
import type { ShelfData } from '../../types/fridge';
import { shelfSteel } from './cabinetSteel';
import { deckMap, shelfTag } from './cabinetSurfaces';

interface BoardProps {
    shelf: ShelfData;
    shelfWidth: number;
    shelfDepth: number;
    cellHeight: number;
    isDimmed: boolean;
    isDarkMode: boolean;
    preview: boolean;
}

// History snapshots clone every shelf. Only spatial changes affect this geometry and shadow map.
function sameBoard(a: BoardProps, b: BoardProps) {
    return a.shelfWidth === b.shelfWidth && a.shelfDepth === b.shelfDepth && a.cellHeight === b.cellHeight
        && a.isDimmed === b.isDimmed && a.isDarkMode === b.isDarkMode && a.preview === b.preview
        && a.shelf.level === b.shelf.level
        && a.shelf.dividers.length === b.shelf.dividers.length
        && a.shelf.dividers.every((x, i) => x === b.shelf.dividers[i])
        && a.shelf.items.length === b.shelf.items.length
        && a.shelf.items.every((item, i) => {
            const other = b.shelf.items[i];
            return item.template === other.template && item.width === other.width
                && item.position === other.position && item.depthPosition === other.depthPosition;
        });
}

export const ShelfBoard = memo(function ShelfBoard({
    shelf, shelfWidth, shelfDepth, cellHeight, isDarkMode, isDimmed, preview,
}: BoardProps) {
    const floor = shelf.level === 0;
    const board = useMemo(() => shelfSteel(shelfWidth, shelfDepth, cellHeight, floor, shelf.dividers, isDarkMode),
        [shelfWidth, shelfDepth, cellHeight, floor, shelf.dividers, isDarkMode]);
    const deck = useMemo(() => deckMap(shelfWidth, shelfDepth, shelf.items, isDarkMode),
        [shelfWidth, shelfDepth, shelf.items, isDarkMode]);
    const tag = useMemo(() => shelfTag(shelf.level), [shelf.level]);
    useEffect(() => () => board.dispose(), [board]);
    useEffect(() => () => deck.dispose(), [deck]);
    useEffect(() => () => tag.dispose(), [tag]);

    return (
        <mesh geometry={board} receiveShadow>
            <meshStandardMaterial key={String(isDimmed)} vertexColors roughness={0.54} metalness={0.16}
                transparent={isDimmed} opacity={isDimmed ? 0.28 : 1} depthWrite={!isDimmed} />
            {!isDimmed && (
                <>
                    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.002, 0]}>
                        <planeGeometry args={[shelfWidth, shelfDepth]} />
                        <meshBasicMaterial map={deck} toneMapped={false} color={!preview ? '#ffffff' : '#d7f1ff'} />
                    </mesh>
                    <mesh position={[-shelfWidth / 2 + 0.38, -0.065, shelfDepth / 2 + (floor ? 0.18 : 0.106)]}>
                        <planeGeometry args={[0.52, 0.214]} />
                        <meshBasicMaterial map={tag} toneMapped={false} />
                    </mesh>
                </>
            )}
        </mesh>
    );
}, sameBoard);
