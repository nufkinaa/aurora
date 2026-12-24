// The logical canvas. Android TV panels do not agree on a dp size (960×540, 1280×720, 1920×1080 for 4K sets),
// so the app lays out at 1080 dp wide, always. It takes a density at which the panel is that wide
// (ui/TvCanvas.kt), so nothing is scaled; when it is not, because the panel's size changed while the app ran,
// this view scales the canvas to the window. The width is the anchor: a 16:10 panel gets a taller canvas.
//
// Everything that reads the window size goes through useTvMetrics (theme.ts), which reads this context first,
// so "76% of the height" is 76% of the canvas.
//
// The video is a SurfaceView, and since Android 7 a SurfaceView follows its ancestors' matrix.
import React, {createContext, useContext, useMemo} from 'react';
import {View, useWindowDimensions} from 'react-native';

const BASE_W = 1080;

type Canvas = {width: number; height: number; scale: number};
const CanvasContext = createContext<Canvas | null>(null);

export const useCanvas = () => useContext(CanvasContext);

export function TvCanvas({children}: {children: React.ReactNode}) {
  const {width, height} = useWindowDimensions();
  const canvas = useMemo<Canvas>(() => {
    const scale = width / BASE_W;
    if (Math.abs(scale - 1) < 0.01) return {width, height, scale: 1};
    return {width: BASE_W, height: Math.round(height / scale), scale};
  }, [width, height]);
  if (canvas.scale === 1) return <CanvasContext.Provider value={canvas}>{children}</CanvasContext.Provider>;
  // Positioned at the origin at its logical size, then moved so its centre
  // meets the window's centre and scaled about that centre: it fills the
  // window exactly.
  return (
    <CanvasContext.Provider value={canvas}>
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: canvas.width,
          height: canvas.height,
          transform: [
            {translateX: (width - canvas.width) / 2},
            {translateY: (height - canvas.height) / 2},
            {scale: canvas.scale},
          ],
        }}>
        {children}
      </View>
    </CanvasContext.Provider>
  );
}
