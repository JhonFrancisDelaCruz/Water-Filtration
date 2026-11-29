import React, { useState } from 'react';
import { View } from 'react-native';
import Svg, { Line, Polyline, Circle, Text as SvgText } from 'react-native-svg';
import { getColors, useTheme } from '../constants/theme';

const HEIGHT = 190;
const PAD = { left: 52, right: 16, top: 12, bottom: 24 };
const ADC_MIN = 0;
const ADC_MAX = 4095;

// data: [{ label: '8 AM', value: 5.1 }, ...]
export default function TurbidityChart({ data }) {
  const { dark } = useTheme();
  const colors = getColors(dark);
  const [width, setWidth] = useState(0);

  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const points = data
    .map((d) => ({ ...d, value: Number(d.value), time: d.timestamp ? Date.parse(d.timestamp) : NaN }))
    .filter((d) => Number.isFinite(d.value) && d.value >= ADC_MIN && d.value <= ADC_MAX);
  const hasTimeRange = points.length > 1 && points.every((d) => Number.isFinite(d.time)) && points[0].time !== points[points.length - 1].time;
  const startTime = hasTimeRange ? points[0].time : 0;
  const timeRange = hasTimeRange ? points[points.length - 1].time - startTime : 0;

  const x = (point, i) => PAD.left + plotW * (hasTimeRange ? (point.time - startTime) / timeRange : i / Math.max(points.length - 1, 1));
  const y = (v) => PAD.top + ((ADC_MAX - v) / (ADC_MAX - ADC_MIN)) * plotH;
  const labelIndexes = new Set(points.length <= 5
    ? points.map((_, i) => i)
    : Array.from({ length: 5 }, (_, i) => Math.round(i * (points.length - 1) / 4)));

  return (
    <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ height: HEIGHT }}>
      {width > 0 && (
        <Svg width={width} height={HEIGHT}>
          {[0, 1, 2, 3, 4].map((i) => {
            const t = ADC_MAX - ((ADC_MAX - ADC_MIN) * i) / 4;
            return (
            <React.Fragment key={t}>
              <Line x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} stroke={colors.grid} strokeWidth={0.8} />
              <SvgText x={PAD.left - 6} y={y(t)} fontSize={8} fill={colors.text} textAnchor="end" alignmentBaseline="middle">
                {Math.round(t)} ADC
              </SvgText>
            </React.Fragment>
          ); })}
          <Polyline
            points={points.map((d, i) => `${x(d, i)},${y(d.value)}`).join(' ')}
            fill="none"
            stroke={colors.accent}
            strokeWidth={1.2}
          />
          {points.map((d, i) => (
            <React.Fragment key={`${d.timestamp || d.label}-${i}`}>
              <Circle cx={x(d, i)} cy={y(d.value)} r={2.5} fill={colors.accent} />
              {labelIndexes.has(i) && <SvgText
                x={x(d, i)}
                y={HEIGHT - 6}
                fontSize={8}
                fill={colors.text}
                textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'}
                alignmentBaseline="alphabetic"
              >
                {d.label}
              </SvgText>}
            </React.Fragment>
          ))}
        </Svg>
      )}
    </View>
  );
}
