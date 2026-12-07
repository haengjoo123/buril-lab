import { ModelLoadBoundary, ModelPlaceholder } from './ModelLoadBoundary';
import { CabinetModelReadyContext } from './cabinetModelReadyContext';
import React, { Suspense, useContext, useRef, useMemo, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import type { ReagentPlacement } from '../../types/fridge';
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

// --- Geometries are now loaded via GLB models ---

export const ItemGeometry: React.FC<{ type: string; defaultColor: string; opacity?: number; scale?: number; isHighlighted?: boolean; expiryLevel?: ExpiryLevel }> = ({ type, defaultColor, opacity = 1, scale = 1, isHighlighted = false, expiryLevel }) => {

    const materialsRef = useRef<{ mat: THREE.MeshStandardMaterial; origColor: THREE.Color }[]>([]);
    const highlightColor = useMemo(() => new THREE.Color('#67e8f9'), []);
    const expiryExpiredColor = useMemo(() => new THREE.Color('#ef4444'), []);
    const expiryWarningColor = useMemo(() => new THREE.Color('#f59e0b'), []);

    useFrame((state) => {
        const entries = materialsRef.current;
        if (entries.length === 0) return;
        for (const { mat, origColor } of entries) {
            if (isHighlighted) {
                const t = state.clock.elapsedTime;
                const intensity = 0.45 + ((Math.sin(t * 7) + 1) * 0.25);
                mat.emissive.copy(highlightColor);
                mat.emissiveIntensity = intensity;
                mat.color.copy(origColor).lerp(highlightColor, 0.45);
            } else if (expiryLevel === 'expired') {
                mat.emissive.copy(expiryExpiredColor);
                mat.emissiveIntensity = 0.35;
                mat.color.copy(expiryExpiredColor);
            } else if (expiryLevel === 'critical') {
                const t = state.clock.elapsedTime;
                const intensity = (Math.sin(t * 4) + 1) * 0.25;
                mat.emissive.copy(expiryExpiredColor);
                mat.emissiveIntensity = intensity;
                mat.color.copy(origColor);
            } else if (expiryLevel === 'warning') {
                const t = state.clock.elapsedTime;
                const intensity = (Math.sin(t * 2) + 1) * 0.12;
                mat.emissive.copy(expiryWarningColor);
                mat.emissiveIntensity = intensity;
                mat.color.copy(origColor);
            } else {
                mat.emissiveIntensity = 0;
                mat.color.copy(origColor);
            }
        }
    });

    const materialProps = {
        transparent: opacity < 1,
        opacity,
        roughness: 0.3,
        metalness: 0.1,
        color: defaultColor
    };

    const model = {
        A: { Component: BrownBottleModel, path: '/models/reagents/brown bottle.glb' },
        B: { Component: PlasticBottleModel, path: '/models/reagents/plastic bottle.glb' },
        C: { Component: GlassBottleModel, path: '/models/reagents/glass.glb' },
        D: { Component: SquareBottleModel, path: '/models/reagents/square bottle.glb' },
    }[type as 'A' | 'B' | 'C' | 'D'];
    if (!model) return null;
    const Model = model.Component;
    return <group scale={scale}>
        <ModelLoadBoundary key={model.path} path={model.path}>
            <Suspense fallback={<ModelPlaceholder />}>
                <Model onMaterialsChange={mats => { materialsRef.current = mats; }} materialProps={materialProps} />
            </Suspense>
        </ModelLoadBoundary>
    </group>;
};

type MaterialEntry = { mat: THREE.MeshStandardMaterial; origColor: THREE.Color };

/** 공통 GLB 모델 로더 팩토리 */
function useReagentGLBModel(
    glbPath: string,
    materialProps: Record<string, unknown>,
    onMaterialsChange: (entries: MaterialEntry[]) => void,
) {
    const { scene } = useGLTF(glbPath);
    const notifyReady = useContext(CabinetModelReadyContext);
    useEffect(() => { notifyReady(); }, [notifyReady, scene]);
    const { clonedScene, allEntries } = useMemo(() => {
        const clone = scene.clone(true);
        const overrideErrorColor = typeof materialProps.opacity === 'number' && materialProps.opacity < 1;
        const nextOpacity = typeof materialProps.opacity === 'number' ? materialProps.opacity : undefined;
        const collected: MaterialEntry[] = [];

        const cloneMaterial = (original: THREE.Material): THREE.Material => {
            const next = original.clone();
            if (next instanceof THREE.MeshStandardMaterial) {
                // 원본 색상 기록 (나중에 복원용)
                const origColor = overrideErrorColor ? new THREE.Color(materialProps.color as string) : next.color.clone();
                if (nextOpacity !== undefined) {
                    next.opacity = nextOpacity;
                    next.transparent = nextOpacity < 1;
                } else {
                    // GLB 원본 투명도 무시 — 불투명으로 강제
                    next.transparent = false;
                    next.opacity = 1;
                }
                if (overrideErrorColor) {
                    next.color.copy(origColor);
                }
                collected.push({ mat: next, origColor });
            }
            return next;
        };

        clone.traverse((node) => {
            if ((node as THREE.Mesh).isMesh) {
                const mesh = node as THREE.Mesh;
                mesh.material = Array.isArray(mesh.material)
                    ? mesh.material.map((mat) => cloneMaterial(mat))
                    : cloneMaterial(mesh.material);
                mesh.castShadow = true;
            }
        });
        const bounds = new THREE.Box3().setFromObject(clone, true);
        const center = bounds.getCenter(new THREE.Vector3());
        clone.position.add(new THREE.Vector3(-center.x, -bounds.min.y, -center.z));
        return { clonedScene: clone, allEntries: collected };
    }, [scene, materialProps.color, materialProps.opacity]);

    useEffect(() => {
        onMaterialsChange(allEntries);
        return () => onMaterialsChange([]);
    }, [onMaterialsChange, allEntries]);

    useEffect(() => () => {
        clonedScene.traverse(node => {
            if ((node as THREE.Mesh).isMesh) {
                const material = (node as THREE.Mesh).material;
                (Array.isArray(material) ? material : [material]).forEach(m => m.dispose());
            }
        });
    }, [clonedScene]);
    return clonedScene;
}

interface GLBModelProps {
    onMaterialsChange: (entries: MaterialEntry[]) => void;
    materialProps: Record<string, unknown>;
}

/** GLB 모델 로더 — brown bottle.glb (갈색병) */
const BrownBottleModel: React.FC<GLBModelProps> = ({ onMaterialsChange, materialProps }) => {
    const clonedScene = useReagentGLBModel('/models/reagents/brown bottle.glb', materialProps, onMaterialsChange);
    return <primitive object={clonedScene} scale={0.5} />;
};

/** GLB 모델 로더 — plastic bottle.glb (플라스틱 통) */
const PlasticBottleModel: React.FC<GLBModelProps> = ({ onMaterialsChange, materialProps }) => {
    const clonedScene = useReagentGLBModel('/models/reagents/plastic bottle.glb', materialProps, onMaterialsChange);
    return <primitive object={clonedScene} scale={0.5} />;
};

/** GLB 모델 로더 — glass.glb (유리병) */
const GlassBottleModel: React.FC<GLBModelProps> = ({ onMaterialsChange, materialProps }) => {
    const clonedScene = useReagentGLBModel('/models/reagents/glass.glb', materialProps, onMaterialsChange);
    return <primitive object={clonedScene} scale={0.5} />;
};

/** GLB 모델 로더 — square bottle.glb (사각병) */
const SquareBottleModel: React.FC<GLBModelProps> = ({ onMaterialsChange, materialProps }) => {
    const clonedScene = useReagentGLBModel('/models/reagents/square bottle.glb', materialProps, onMaterialsChange);
    return <primitive object={clonedScene} scale={0.5} />;
};

// Preload GLB models
useGLTF.preload('/models/reagents/brown bottle.glb');
useGLTF.preload('/models/reagents/plastic bottle.glb');
useGLTF.preload('/models/reagents/glass.glb');
useGLTF.preload('/models/reagents/square bottle.glb');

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

    const CONTAINER_COLORS: Record<string, string> = { A: '#8D6E63', B: '#F5F5F5', C: '#D7CCC8', D: '#eeeeee' };
    const defaultColor = isGhost ? (isValid ? '#4ade80' : '#ef4444') : (CONTAINER_COLORS[item.template] || '#8D6E63');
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
    const labelY = useMemo(() => {
        const baseHeights: Record<string, number> = { A: 1.1, B: 1.2, C: 1.0, D: 1.1 };
        return (baseHeights[item.template] || 1.1) * scale;
    }, [item.template, scale]);

    const showLabel = !isGhost && !isBeingDragged && !dimmed;
    const labelColor = isDarkMode ? '#e2e8f0' : '#1e293b';
    const labelOutlineColor = isDarkMode ? '#020617' : '#ffffff';

    // 카메라 극각(polar angle) 기반 텍스트 방향 및 실제 모델 높이 감지
    const labelGroupRef = useRef<THREE.Group>(null);
    const geometryGroupRef = useRef<THREE.Group>(null);
    const lastScale = useRef<number>(0);
    const lastTemplate = useRef(item.template);
    const lastMeshUuid = useRef<string | undefined>(undefined);
    const measuredYRef = useRef<number | null>(null);

    useFrame(({ camera }) => {
        const labelGroup = labelGroupRef.current;
        if (!labelGroup) return;

        // 1. 실제 모델의 Bounding Box를 이용한 정밀한 높이 계산 (스케일 변경 시만 재계산)
        const meshUuid = geometryGroupRef.current?.getObjectByProperty('isMesh', true)?.uuid;
        if (geometryGroupRef.current && (lastScale.current !== scale || lastTemplate.current !== item.template || meshUuid !== lastMeshUuid.current)) {
            geometryGroupRef.current.updateMatrixWorld(true);
            const box = new THREE.Box3().setFromObject(geometryGroupRef.current);
            const height = box.max.y - box.min.y;
            
            // 높이가 정상적으로 계산되었을 경우에만 적용
            if (height > 0 && height !== Infinity) {
                // anchorY="bottom"이므로 두 줄 라벨도 병 상단 바로 위에서 위로 쌓인다
                const margin = 0.05;
                measuredYRef.current = height + margin;
                lastScale.current = scale;
                lastTemplate.current = item.template;
                lastMeshUuid.current = meshUuid;
            }
        }

        // React 리렌더링(클릭 등) 시 position prop이 덮어씌워지는 것을 방지하기 위해 
        // 측정된 값이 있다면 매 프레임 y 좌표를 강제 고정
        if (measuredYRef.current !== null) {
            labelGroup.position.y = measuredYRef.current;
        }

        // 2. 카메라 방향에 따른 텍스트 전환 (위에서 볼때 눕기)
        const dir = new THREE.Vector3();
        camera.getWorldDirection(dir);
        const polarAngle = Math.acos(-dir.y);
        const isTopView = polarAngle < Math.PI / 4;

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
            position={position as any /* eslint-disable-line @typescript-eslint/no-explicit-any */}
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
            onPointerEnter={handlePointerEnter}
            onPointerLeave={handlePointerLeave}
        >
            <animated.group ref={geometryGroupRef}>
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
            </animated.group>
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
