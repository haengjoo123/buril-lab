import { useEffect, useRef } from 'react';

/** Longest side of the frame handed to the decoder; larger frames only cost time. */
const MAX_DECODE_SIDE = 960;
const SCAN_INTERVAL_MS = 250;
const REPEAT_AFTER_MS = 2500;

/** jsQR is about 130 KB, so a view that can scan opens without waiting for it. */
export const loadQrDecoder = () => import('jsqr').then((module) => module.default);

/**
 * Decodes QR codes from a live video element a few times a second.
 *
 * Decoding runs on a downscaled copy of the frame in a plain canvas, so it
 * works on every browser and in the native web view without a camera plugin.
 * The same text is reported again only after `REPEAT_AFTER_MS`, so holding a
 * label in view does not flood the caller.
 */
export function useQrScan(
    getVideo: () => HTMLVideoElement | null | undefined,
    enabled: boolean,
    onText: (text: string) => void,
): void {
    const onTextRef = useRef(onText);
    const getVideoRef = useRef(getVideo);
    useEffect(() => {
        onTextRef.current = onText;
        getVideoRef.current = getVideo;
    });

    // Fetched ahead of the first scan, so scanning also works if the connection drops before it.
    useEffect(() => { void loadQrDecoder().catch(() => undefined); }, []);

    useEffect(() => {
        if (!enabled) return;
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) return;
        const lastSeen = new Map<string, number>();
        let stopped = false;
        let timer: number | undefined;

        void loadQrDecoder().then((jsQR) => {
            if (stopped) return;
            const tick = () => {
                if (stopped) return;
                const video = getVideoRef.current();
                if (video && video.readyState >= 2 && video.videoWidth > 0) {
                    const scale = Math.min(1, MAX_DECODE_SIDE / Math.max(video.videoWidth, video.videoHeight));
                    const width = Math.round(video.videoWidth * scale);
                    const height = Math.round(video.videoHeight * scale);
                    if (canvas.width !== width) canvas.width = width;
                    if (canvas.height !== height) canvas.height = height;
                    context.drawImage(video, 0, 0, width, height);
                    const result = jsQR(context.getImageData(0, 0, width, height).data, width, height, { inversionAttempts: 'dontInvert' });
                    const text = result?.data?.trim();
                    if (text) {
                        const now = Date.now();
                        const previous = lastSeen.get(text);
                        if (previous === undefined || now - previous >= REPEAT_AFTER_MS) {
                            lastSeen.set(text, now);
                            onTextRef.current(text);
                        }
                    }
                }
                timer = window.setTimeout(tick, SCAN_INTERVAL_MS);
            };
            timer = window.setTimeout(tick, SCAN_INTERVAL_MS);
        }).catch(() => {
            // Label OCR and typing still work without the decoder.
        });
        return () => {
            stopped = true;
            window.clearTimeout(timer);
        };
    }, [enabled]);
}
