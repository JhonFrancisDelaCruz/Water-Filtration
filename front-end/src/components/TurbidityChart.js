import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient,
  Path,
  Stop,
  Text as SvgText,
} from 'react-native-svg';
import { getColors, useTheme } from '../constants/theme';

const HEIGHT = 220;
const PAD = { left: 44, right: 12, top: 20, bottom: 34 };
const ADC_MIN = 0;
const ADC_MAX = 4095;
const POINT_SPACING = 40;
const LATEST_EDGE_THRESHOLD = 20;
const Y_TICKS = [4095, 3072, 2048, 1024, 0];
const TIME_ZONE = 'Asia/Manila';

function createLinePath(points, getX, getY) {
  if (!points.length) return '';

  const coordinates = points.map((point, index) => ({
    x: getX(point, index),
    y: getY(point.value),
  }));
  return coordinates
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`)
    .join(' ');
}

function pointKey(point) {
  return String(point.id ?? point.device_reading_id ?? `${point.time}:${point.value}`);
}

export default function TurbidityChart({ data }) {
  const { dark } = useTheme();
  const colors = getColors(dark);
  const [width, setWidth] = useState(0);
  const [selectedKey, setSelectedKey] = useState(null);
  const [scrollOffset, setScrollOffset] = useState(0);
  const selectedKeyRef = useRef(null);
  const scrollRef = useRef(null);
  const hasPositionedInitially = useRef(false);
  const isAtLatest = useRef(true);
  const isUserScrolling = useRef(false);

  const points = useMemo(() => data
    .map((point) => ({
      ...point,
      value: Number(point.value),
      time: point.timestamp ? Date.parse(point.timestamp) : NaN,
    }))
    .filter((point) => (
      Number.isFinite(point.value)
      && point.value >= ADC_MIN
      && point.value <= ADC_MAX
      && Number.isFinite(point.time)
    ))
    .sort((a, b) => a.time - b.time), [data]);
  const latestPoint = points[points.length - 1];
  const latestPointKey = latestPoint
    ? `${pointKey(latestPoint)}:${latestPoint.value}`
    : null;

  const viewportWidth = Math.max(0, width - PAD.left);
  const plotWidth = Math.max(
    0,
    width - PAD.left - PAD.right,
    (points.length - 1) * POINT_SPACING,
  );
  const contentWidth = plotWidth + PAD.right;
  const plotHeight = HEIGHT - PAD.top - PAD.bottom;
  const timeRange = points.length > 1 ? points[points.length - 1].time - points[0].time : 0;
  const getX = (point, index) => (
    plotWidth * (
      timeRange > 0
        ? (point.time - points[0].time) / timeRange
        : index / Math.max(points.length - 1, 1)
    )
  );
  const getY = (value) => PAD.top + ((ADC_MAX - value) / ADC_MAX) * plotHeight;
  const linePath = createLinePath(points, getX, getY);
  const areaPath = points.length > 1
    ? `${linePath} L ${getX(points[points.length - 1], points.length - 1)} ${PAD.top + plotHeight} L ${getX(points[0], 0)} ${PAD.top + plotHeight} Z`
    : '';
  const labelIndexes = new Set(
    points.length <= 4
      ? points.map((_, index) => index)
      : Array.from({ length: 4 }, (_, index) => Math.round(index * (points.length - 1) / 3)),
  );
  const selectedPoint = points.find((point) => pointKey(point) === selectedKey);
  const selectedIsAverage = selectedPoint?.aggregation === 'hour' || selectedPoint?.aggregation === 'day';
  const selectedStatusTimestamp = selectedPoint?.sampleTimestamp
    ? new Date(selectedPoint.sampleTimestamp).toLocaleString([], {
      timeZone: TIME_ZONE,
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    : null;
  const selectedIndex = selectedPoint ? points.indexOf(selectedPoint) : -1;
  const selectedX = selectedIndex >= 0
    ? PAD.left + getX(selectedPoint, selectedIndex) - scrollOffset
    : 0;
  const selectedY = selectedIndex >= 0 ? getY(selectedPoint.value) : 0;
  const selectedIsVisible = selectedX >= PAD.left && selectedX <= width - PAD.right;
  const tooltipWidth = Math.min(184, Math.max(150, width - 16));
  const tooltipLeft = Math.max(8, Math.min(selectedX - tooltipWidth / 2, width - tooltipWidth - 8));
  const tooltipTop = selectedY < PAD.top + 88 ? selectedY + 12 : selectedY - 88;

  useEffect(() => {
    if (width <= PAD.left || points.length === 0 || !scrollRef.current) return;

    const frame = requestAnimationFrame(() => {
      if (!hasPositionedInitially.current) {
        scrollRef.current?.scrollToEnd({ animated: false });
        hasPositionedInitially.current = true;
        isAtLatest.current = true;
      } else if (isAtLatest.current && !isUserScrolling.current) {
        scrollRef.current?.scrollToEnd({ animated: false });
      }
    });

    return () => cancelAnimationFrame(frame);
  }, [width, contentWidth, points.length, latestPointKey]);

  const updateScrollPosition = (event) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    if (selectedKeyRef.current) setScrollOffset(contentOffset.x);
    isAtLatest.current = contentOffset.x + layoutMeasurement.width
      >= contentSize.width - LATEST_EDGE_THRESHOLD;
  };

  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={{
        height: HEIGHT,
        overflow: 'hidden',
        borderRadius: 14,
        backgroundColor: colors.surface,
      }}
    >
      {width > PAD.left + PAD.right && (
        <View style={{ width, height: HEIGHT, flexDirection: 'row' }}>
          <Svg width={PAD.left} height={HEIGHT}>
            <SvgText
              x={3}
              y={11}
              fontSize={8}
              fill={colors.mutedText}
              textAnchor="start"
            >
              ADC
            </SvgText>
            {Y_TICKS.map((value) => {
              const y = getY(value);
              return (
                <React.Fragment key={value}>
                  <Line
                    x1={PAD.left - 4}
                    x2={PAD.left}
                    y1={y}
                    y2={y}
                    stroke={colors.grid}
                    strokeOpacity={dark ? 0.3 : 0.18}
                    strokeWidth={1}
                  />
                  <SvgText
                    x={PAD.left - 7}
                    y={y}
                    fontSize={9}
                    fill={colors.mutedText}
                    textAnchor="end"
                    alignmentBaseline="middle"
                  >
                    {value.toLocaleString()}
                  </SvgText>
                </React.Fragment>
              );
            })}
          </Svg>

          <ScrollView
            ref={scrollRef}
            horizontal
            nestedScrollEnabled
            scrollEnabled={contentWidth > viewportWidth}
            showsHorizontalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={updateScrollPosition}
            onScrollBeginDrag={() => { isUserScrolling.current = true; }}
            onScrollEndDrag={(event) => {
              updateScrollPosition(event);
              isUserScrolling.current = false;
            }}
            onMomentumScrollBegin={() => { isUserScrolling.current = true; }}
            onMomentumScrollEnd={(event) => {
              updateScrollPosition(event);
              isUserScrolling.current = false;
            }}
            style={{ width: viewportWidth, flexGrow: 0 }}
          >
            <Svg width={contentWidth} height={HEIGHT}>
              <Defs>
                <LinearGradient id="turbidityArea" x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={colors.accent} stopOpacity="0.24" />
                  <Stop offset="1" stopColor={colors.accent} stopOpacity="0.015" />
                </LinearGradient>
              </Defs>

              {Y_TICKS.map((value) => {
                const y = getY(value);
                return (
                  <Line
                    key={value}
                    x1={0}
                    x2={plotWidth}
                    y1={y}
                    y2={y}
                    stroke={colors.grid}
                    strokeOpacity={dark ? 0.3 : 0.18}
                    strokeWidth={1}
                  />
                );
              })}

              {areaPath ? <Path d={areaPath} fill="url(#turbidityArea)" /> : null}
              {linePath ? (
                <Path
                  d={linePath}
                  fill="none"
                  stroke={colors.accent}
                  strokeWidth={2.8}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ) : null}

              {points.map((point, index) => {
                const x = getX(point, index);
                const y = getY(point.value);
                const isLatest = index === points.length - 1;

                return (
                  <React.Fragment key={`${pointKey(point)}-${index}`}>
                    <Circle
                      cx={x}
                      cy={y}
                      r={3}
                      fill={colors.accent}
                      stroke={colors.card}
                      strokeWidth={1.2}
                    />
                    {isLatest && (
                      <Circle
                        cx={x}
                        cy={y}
                        r={8}
                        fill={colors.accent}
                        fillOpacity={0.16}
                      />
                    )}
                    {isLatest && (
                      <Circle
                        cx={x}
                        cy={y}
                        r={4.5}
                        fill={colors.accent}
                        stroke={colors.card}
                        strokeWidth={2}
                      />
                    )}
                    <Circle
                      cx={x}
                      cy={y}
                      r={11}
                      fill="transparent"
                      onPress={() => {
                        const key = pointKey(point);
                        selectedKeyRef.current = key;
                        setSelectedKey(key);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`${point.value} ADC at ${new Date(point.time).toLocaleString([], {
                        timeZone: TIME_ZONE,
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}`}
                    />
                    {labelIndexes.has(index) && (
                      <SvgText
                        x={x}
                        y={HEIGHT - 9}
                        fontSize={9}
                        fill={colors.mutedText}
                        textAnchor={index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle'}
                        alignmentBaseline="alphabetic"
                      >
                        {point.label || new Date(point.time).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          timeZone: TIME_ZONE,
                        })}
                      </SvgText>
                    )}
                  </React.Fragment>
                );
              })}
            </Svg>
          </ScrollView>
        </View>
      )}

      {selectedPoint && selectedIsVisible && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: tooltipLeft,
            top: tooltipTop,
            width: tooltipWidth,
            paddingHorizontal: 10,
            paddingVertical: 7,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.card,
            elevation: 4,
            shadowColor: '#000',
            shadowOpacity: 0.16,
            shadowRadius: 8,
            shadowOffset: { width: 0, height: 3 },
          }}
        >
          <Text style={{ color: colors.textStrong, fontSize: 12, fontWeight: '700' }}>
            {selectedIsAverage ? 'Average' : 'Reading'}: {String(selectedPoint.value)} ADC
          </Text>
          <Text style={{ color: colors.mutedText, fontSize: 9, marginTop: 2 }}>
            {selectedIsAverage ? 'Bucket starting ' : ''}{new Date(selectedPoint.time).toLocaleString([], {
              timeZone: TIME_ZONE,
              year: 'numeric',
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            })}
          </Text>
          {selectedIsAverage ? (
            <Text style={{ color: colors.mutedText, fontSize: 9, marginTop: 2 }}>
              {selectedPoint.aggregation === 'hour' ? 'Hourly' : 'Daily'} average of {selectedPoint.count} readings
            </Text>
          ) : null}
          <Text style={{ color: colors.mutedText, fontSize: 9, marginTop: 2 }}>
            {selectedIsAverage ? 'Latest source status' : 'Water status'}: {selectedPoint.water_status || 'Not recorded'}
          </Text>
          {selectedIsAverage && selectedStatusTimestamp ? (
            <Text style={{ color: colors.mutedText, fontSize: 8, marginTop: 1 }}>
              Last reading: {selectedStatusTimestamp}
            </Text>
          ) : null}
        </View>
      )}
    </View>
  );
}
