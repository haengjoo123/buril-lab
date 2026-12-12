import { ModelLoadBoundary, ModelPlaceholder } from './ModelLoadBoundary';
import { CabinetModelReadyContext } from './cabinetModelReadyContext';
import React, { Suspense, useContext, useRef, useMemo, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { MODEL_BY_TYPE, shouldShowDetail } from '../../utils/reagentModels';
import type { ReagentPlacement, ReagentTemplateType } from '../../types/fridge';
import { useSpring, animated } from '@react-spring/three';
import { useFridgeStore } from '../../store/fridgeStore';
import * as THREE from 'three';
import { useGLTF, Text } from '@react-three/drei';
import { getExpiryStatus, type ExpiryLevel } from '../../utils/expiryStatus';
import { hasManufacturerDate } from '../../utils/manufacturerDate';
import { CONTAINER_BASE_WIDTHS, MESH_BASE_WIDTHS, TEMPLATE_DEPTHS } from '../../utils/reagentPlacementMetrics';
import type { StorageCompatMark } from '../../utils/storageCompatibilityChecker';

interface ReagentItemProps {
    item: ReagentPlacement;
    shelfWidth: number;
    shelfDepth?: number;
    isGhost?: boolean;
    isValid?: boolean;
    /** PLACE 모드에서 비선택 선반의 시약 비활성화 시각 처리 */
    dimmed?: boolean;
    isDarkMode?: boolean;
    /** 보관 호환성: danger/warning은 실선 링, review(확인 필요)는 점선 링 */
    compatMark?: StorageCompatMark;
}

export { CONTAINER_BASE_WIDTHS } from '../../utils/reagentPlacementMetrics';

/** 라벨 글자 크기와 줄 너비 (월드 유닛). 두 줄까지 감싼다. */
const LABEL_FONT_SIZE = 0.16;
const LABEL_MAX_WIDTH = 0.66;
/** 두 줄에 들어가는 대략적인 폭 (한글 1, 그 외 0.58 단위) — 영문 약 12자, 한글 약 7자 */
const LABEL_MAX_UNITS = 7.4;

const isWideChar = (char: string) => {
    const code = char.codePointAt(0) ?? 0;
    // Hangul Jamo, CJK symbols/ideographs, Hangul syllables, full-width forms
    return (code >= 0x1100 && code <= 0x11ff) || (code >= 0x3000 && code <= 0x9fff)
        || (code >= 0xac00 && code <= 0xd7af) || (code >= 0xff00 && code <= 0xffef);
};

/** 긴 이름은 두 줄에 들어가는 만큼만 남기고 말줄임 */
function formatBottleLabel(name: string): string {
    const trimmed = name.trim();
    const chars = [...trimmed];
    const total = chars.reduce((sum, char) => sum + (isWideChar(char) ? 1 : 0.58), 0);
    if (total <= LABEL_MAX_UNITS) return trimmed;

    const budget = LABEL_MAX_UNITS - 0.6; // room for the ellipsis
    let used = 0;
    let result = '';
    for (const char of chars) {
        const width = isWideChar(char) ? 1 : 0.58;
        if (used + width > budget) break;
        used += width;
        result += char;
    }
    return `${result.trimEnd()}…`;
}

const COMPAT_RING_COLORS: Record<StorageCompatMark, string> = {
    danger: '#ef4444',
    warning: '#f97316',
    review: '#f59e0b',
};
const REVIEW_RING_DASHES = 12;

/** 병 바닥 둘레의 링: 확정 충돌은 실선(빨강/주황), 확인 필요는 호박색 점선 */
const CompatRing: React.FC<{ mark: StorageCompatMark; radius: number; dimmed: boolean }> = ({ mark, radius, dimmed }) => {
    const color = COMPAT_RING_COLORS[mark];
    const opacity = dimmed ? 0.35 : 0.95;
    const inner = radius;
    const outer = radius + 0.04;

    if (mark !== 'review') {
        return (
            <mesh rotation-x={-Math.PI / 2} position-y={0.012} renderOrder={2}>
                <ringGeometry args={[inner, outer, 48]} />
                <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} toneMapped={false} />
            </mesh>
        );
    }

    const step = (Math.PI * 2) / REVIEW_RING_DASHES;
    return (
        <group rotation-x={-Math.PI / 2} position-y={0.012} renderOrder={2}>
            {Array.from({ length: REVIEW_RING_DASHES }, (_, index) => (
                <mesh key={index}>
                    <ringGeometry args={[inner, outer, 6, 1, index * step, step * 0.55]} />
                    <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} toneMapped={false} />
                </mesh>
            ))}
        </group>
    );
};

interface GeometryProps {
    type: ReagentTemplateType;
    defaultColor: string;
    opacity?: number;
    scale?: number;
    isHighlighted?: boolean;
    expiryLevel?: ExpiryLevel;
}

const highlight = new THREE.Color('#67e8f9');
const expired = new THREE.Color('#ef4444');
const warning = new THREE.Color('#f59e0b');

// The GLTF cache owns the geometry and original materials. Only stateful
// instances need private materials, including during a drag or expiry alert.
function ModelInstance({ scene, defaultColor, opacity = 1, isHighlighted, expiryLevel }: GeometryProps & { scene: THREE.Group }) {
    const tint = isHighlighted ? highlight : expiryLevel === 'warning' ? warning
        : expiryLevel === 'expired' || expiryLevel === 'critical' ? expired : null;
    const solidRed = !isHighlighted && expiryLevel === 'expired';
    const { object, setGlow, dispose } = useMemo(() => {
        const object = scene.clone(true);
        const materials: THREE.MeshStandardMaterial[] = [];
        if (tint || opacity < 1) {
            object.traverse(node => {
                if (!(node instanceof THREE.Mesh)) return;
                const mat = node.material.clone() as THREE.MeshStandardMaterial;
                if (opacity < 1) {
                    mat.transparent = true;
                    mat.opacity *= opacity;
                    mat.vertexColors = false;
                    mat.color.set(defaultColor);
                }
                if (solidRed) {
                    mat.vertexColors = false;
                    mat.color.copy(expired);
                }
                if (tint) mat.emissive.copy(tint);
                materials.push(mat);
                node.material = mat;
            });
        }
        return {
            object,
            setGlow(intensity: number) {
                for (const mat of materials) mat.emissiveIntensity = intensity;
            },
            dispose() { materials.forEach(mat => mat.dispose()); },
        };
    }, [scene, tint, solidRed, defaultColor, opacity]);
    useEffect(() => dispose, [dispose]);

    useFrame(({ clock }) => {
        if (!tint) return;
        const time = clock.elapsedTime;
        const intensity = isHighlighted ? 0.7 + Math.sin(time * 7) * 0.25
            : solidRed ? 0.35 : expiryLevel === 'critical' ? (1 + Math.sin(time * 4)) * 0.25
                : (1 + Math.sin(time * 2)) * 0.12;
        setGlow(intensity);
    });
    return <primitive object={object} dispose={null} />;
}

function DetailedModel(props: GeometryProps) {
    const { scene } = useGLTF(MODEL_BY_TYPE[props.type].detailUrl);
    return <ModelInstance {...props} scene={scene} />;
}

function LoadedModel({ detailed, ...props }: GeometryProps & { detailed: boolean }) {
    const model = MODEL_BY_TYPE[props.type];
    const { scene } = useGLTF(model.modelUrl);
    const notifyReady = useContext(CabinetModelReadyContext);
    useEffect(() => { notifyReady(); }, [notifyReady, scene]);
    const base = <ModelInstance {...props} scene={scene} />;
    if (!detailed) return base;
    return <ModelLoadBoundary path={model.detailUrl} fallback={base}>
        <Suspense fallback={base}><DetailedModel {...props} /></Suspense>
    </ModelLoadBoundary>;
}

export const ItemGeometry: React.FC<GeometryProps> = props => {
    const ref = useRef<THREE.Group>(null);
    const center = useMemo(() => new THREE.Vector3(), []);
    const model = MODEL_BY_TYPE[props.type];
    const scale = props.scale ?? 1;
    const [detailed, setDetailed] = React.useState(false);
    const target = useRef(false);
    useFrame(({ camera, size }) => {
        const group = ref.current;
        if (!group) return;
        const view = camera.matrixWorldInverse;
        center.set(0, model.y / 2, 0).applyMatrix4(group.matrixWorld).applyMatrix4(view);
        const projection = camera.projectionMatrix.elements;
        const distance = projection[15] === 1 ? 1 : -center.z;
        // Axis-aligned bounds projected onto the screen, in CSS pixels (independent of DPR).
        const m = view.elements;
        const pixelsPerUnit = distance > 0 ? size.height * projection[5] / (2 * distance) : 0;
        const extent = Math.max(
            Math.abs(m[0]) * model.x + Math.abs(m[4]) * model.y + Math.abs(m[8]) * model.z,
            Math.abs(m[1]) * model.x + Math.abs(m[5]) * model.y + Math.abs(m[9]) * model.z,
        );
        const pixels = pixelsPerUnit * scale * extent;
        const visible = Math.abs(center.x) * pixelsPerUnit < size.width / 2 + pixels
            && Math.abs(center.y) * pixelsPerUnit < size.height / 2 + pixels;
        const next = visible && shouldShowDetail(pixels, target.current, size.width);
        if (next !== target.current) {
            target.current = next;
            setDetailed(next);
        }
    });
    return <group ref={ref} scale={scale}>
        <ModelLoadBoundary key={model.modelUrl} path={model.modelUrl}>
            <Suspense fallback={<ModelPlaceholder />}>
                <LoadedModel {...props} detailed={detailed} />
            </Suspense>
        </ModelLoadBoundary>
    </group>;
};

export const ReagentItem: React.FC<ReagentItemProps> = ({ item, shelfWidth, shelfDepth = 2, isGhost, isValid = true, dimmed = false, isDarkMode = false, compatMark }) => {
    const setDraggedItem = useFridgeStore(s => s.setDraggedItem);
    const mode = useFridgeStore(s => s.mode);
    // Select the answers, not the values: a drag or a highlight then re-renders
    // only the bottle it concerns instead of every bottle in the cabinet.
    const isBeingDragged = useFridgeStore(s => s.draggedItem?.id === item.id);
    const isHighlighted = useFridgeStore(s => (Array.isArray(s.highlightedItemId)
        ? s.highlightedItemId.includes(item.id)
        : s.highlightedItemId === item.id));

    const setSelectedReagentId = useFridgeStore(s => s.setSelectedReagentId);
    const setHighlightedItemId = useFridgeStore(s => s.setHighlightedItemId);
    const clickStart = React.useRef(0);

    // Auto-clear highlight after 5 seconds
    useEffect(() => {
        if (!isHighlighted) return;
        const timer = setTimeout(() => {
            setHighlightedItemId(null);
        }, 5000);
        return () => clearTimeout(timer);
    }, [isHighlighted, setHighlightedItemId]);

    const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
        if (isGhost) return;
        e.stopPropagation();
        clickStart.current = Date.now();

        // VIEW mode: only allow click (no drag)
        if (mode === 'VIEW') return;

        setDraggedItem({ id: item.id, originalShelfId: item.shelfId, originalPosition: item.position, originalDepthPosition: item.depthPosition });

        // 시각적 피드백
        document.body.style.cursor = 'grabbing';
    };

    const handlePointerUp = (e: ThreeEvent<PointerEvent>) => {
        if (isGhost) return;

        // Click Detection
        const elapsed = Date.now() - clickStart.current;
        if (elapsed < 200) {
            e.stopPropagation();
            // If highlighted, clear highlight on click
            if (isHighlighted) {
                setHighlightedItemId(null);
            }
            setSelectedReagentId(item.id);
            // Clicked -> Clear drag immediately so it doesn't count as drag
            if (mode !== 'VIEW') setDraggedItem(null);
            document.body.style.cursor = 'default';
            return;
        }

        if (isBeingDragged) {
            e.stopPropagation();
            document.body.style.cursor = 'default';
            setDraggedItem(null);
        }
    };

    const handlePointerEnter = (e: ThreeEvent<PointerEvent>) => {
        if (isGhost) return;
        e.stopPropagation();
        if (mode !== 'VIEW') {
            document.body.style.cursor = 'grab';
        }
    };

    const handlePointerLeave = () => {
        if (isGhost) return;
        document.body.style.cursor = 'default';
    };

    const centerPct = item.position + item.width / 2;
    const x = (centerPct / 100) * shelfWidth - shelfWidth / 2;
    const depthPos = item.depthPosition ?? 50;
    const z = (depthPos / 100) * shelfDepth - shelfDepth / 2;

    const { position } = useSpring({
        position: [x, 0, z],
        config: { mass: 1, tension: 170, friction: 26 }
    });

    const defaultColor = isGhost ? (isValid ? '#4ade80' : '#ef4444') : MODEL_BY_TYPE[item.template].color;
    let opacity = isGhost ? 0.6 : isBeingDragged ? 0.4 : 1;
    if (dimmed) opacity *= 0.5;

    const scale = item.width / (CONTAINER_BASE_WIDTHS[item.template] || 10);

    // 라벨 표시 텍스트 — 두 줄(영문 약 12자)까지 표시, 초과 시 말줄임
    const labelText = useMemo(() => formatBottleLabel(item.name || ''), [item.name]);

    // 호환성 링 반지름: 병의 실제 폭/깊이 기준
    const compatRingRadius = useMemo(() => {
        const footprint = Math.max(MESH_BASE_WIDTHS[item.template] || 0.45, TEMPLATE_DEPTHS[item.template] || 0.45);
        return (footprint * scale) / 2 + 0.05;
    }, [item.template, scale]);

    // 병 높이에 따른 텍스트 Y 위치 (병 상단 약간 위)
    const labelY = MODEL_BY_TYPE[item.template].y * scale + 0.05;

    const showLabel = !isGhost && !isBeingDragged && !dimmed;
    const labelColor = isDarkMode ? '#e2e8f0' : '#1e293b';
    const labelOutlineColor = isDarkMode ? '#020617' : '#ffffff';

    const labelGroupRef = useRef<THREE.Group>(null);
    useFrame(({ camera }) => {
        const labelGroup = labelGroupRef.current;
        if (!labelGroup) return;
        const isTopView = camera.matrixWorld.elements[9] > Math.SQRT1_2;
        if (isTopView) {
            // 위에서 보기: 바닥에 눕힘
            labelGroup.rotation.set(-Math.PI / 2, 0, 0);
        } else {
            // 일반 뷰: 패널이 항상 카메라를 바라보도록
            labelGroup.quaternion.copy(camera.quaternion);
        }
    });

    return (
        <animated.group
            name={item.id}
            position={position as any /* eslint-disable-line @typescript-eslint/no-explicit-any */}
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
            onPointerEnter={handlePointerEnter}
            onPointerLeave={handlePointerLeave}
        >
            <group>
                <ItemGeometry
                    type={item.template}
                    defaultColor={defaultColor}
                    opacity={opacity}
                    scale={scale}
                    isHighlighted={isHighlighted}
                    expiryLevel={(() => {
                        if (isGhost || dimmed) return undefined;
                        const status = getExpiryStatus(hasManufacturerDate(item.manufacturerDateType) ? item.expiryDate : null);
                        return status?.level ?? undefined;
                    })()}
                />
            </group>
            {compatMark && !isGhost && !isBeingDragged && (
                <CompatRing mark={compatMark} radius={compatRingRadius} dimmed={dimmed} />
            )}
            {/* 시약명 3D 텍스트 라벨 */}
            {isHighlighted && !isGhost && (
                <mesh position={[0, labelY + 0.5, 0]}>
                    <sphereGeometry args={[0.08, 24, 24]} />
                    <meshBasicMaterial color="#a5f3fc" transparent opacity={0.95} toneMapped={false} />
                </mesh>
            )}
            {showLabel && labelText && (
                <group ref={labelGroupRef} position={[0, labelY, 0]}>
                    <Text
                        fontSize={LABEL_FONT_SIZE} // 사이즈 고정
                        color={labelColor}
                        anchorX="center"
                        anchorY="bottom"
                        maxWidth={LABEL_MAX_WIDTH}
                        lineHeight={1.05}
                        overflowWrap="break-word"
                        textAlign="center"
                        outlineWidth={0.02}
                        outlineColor={labelOutlineColor}
                        font="/fonts/NotoSansKR-Medium.ttf"
                        position-z={0} // Z-fighting 방지 및 정위치 확보
                    >
                        {labelText}
                    </Text>
                </group>
            )}
        </animated.group>
    );
};
