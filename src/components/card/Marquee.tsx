/**
 * A line that scrolls sideways for ever (the banner's feature line, the row of brand tiles).
 * The content is measured once, repeated enough times to cover the row, and moved left by exactly one
 * copy per turn, so the loop has no seam. Runs on the native driver; drawn once and still under Jest and
 * when the phone asks for reduced motion.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, ScrollView, StyleProp, View, ViewStyle } from 'react-native';
import { motionAllowed } from './fx';

export function Marquee({ children, speed = 50, style }: {
  children: React.ReactNode;
  /** Points per second. */
  speed?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const [contentW, setContentW] = useState(0);
  const [rowW, setRowW] = useState(0);
  const x = useRef(new Animated.Value(0)).current;
  const moving = motionAllowed();

  useEffect(() => {
    if (!moving || contentW <= 0) return undefined;
    x.setValue(0);
    const loop = Animated.loop(
      Animated.timing(x, { toValue: -contentW, duration: (contentW / Math.max(1, speed)) * 1000, easing: Easing.linear, useNativeDriver: true }),
    );
    loop.start();
    return () => { loop.stop(); x.setValue(0); };
  }, [moving, contentW, speed, x]);

  // One measured copy, plus as many as it takes to fill the row while that copy slides out.
  const extra = moving && contentW > 0 ? Math.max(1, Math.ceil(rowW / contentW)) : 0;

  return (
    // A horizontal scroller lets the content be as wide as it likes (a plain row would wrap the text);
    // it is not scrollable by hand.
    <ScrollView
      horizontal scrollEnabled={false} showsHorizontalScrollIndicator={false} pointerEvents="none"
      style={style} onLayout={e => setRowW(e.nativeEvent.layout.width)}
    >
      <Animated.View style={{ flexDirection: 'row', transform: [{ translateX: x }] }}>
        <View style={{ flexDirection: 'row' }} onLayout={e => setContentW(e.nativeEvent.layout.width)}>{children}</View>
        {Array.from({ length: extra }, (_, i) => (
          <View key={i} style={{ flexDirection: 'row' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {children}
          </View>
        ))}
      </Animated.View>
    </ScrollView>
  );
}
