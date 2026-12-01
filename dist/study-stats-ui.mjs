import {dayKey} from './learning-core.mjs?v=6';
import {calendarDays, formatStudyTime, shiftMonth, STUDY_MODULES, summarizeStudy} from './study-analytics.mjs?v=44';

const dateTitle = key => {
  const [year, month, day] = key.split('-').map(Number);
  return `${year} 年 ${month} 月${day ? ' ' + day + ' 日' : ''}`;
};

const HEAT_COLORS = [[213, 242, 220], [146, 208, 175], [68, 163, 138], [24, 112, 104], [10, 55, 54]];
const rgb = channels => `rgb(${channels.join(', ')})`;
const gradient = `linear-gradient(to right, ${HEAT_COLORS.map(rgb).join(', ')})`;

function relativeLuminance(channels) {
  const linear = channels.map(channel => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

export function studyHeatColors(values) {
  const distinct = [...new Set(values.filter(value => value > 0))].sort((a, b) => a - b);
  return new Map(distinct.map((value, index) => {
    // Spread the month's distinct measurements across the spectrum so near neighbours get separate shades.
    const position = (distinct.length === 1 ? 0.5 : index / (distinct.length - 1)) * (HEAT_COLORS.length - 1);
    const left = Math.min(Math.floor(position), HEAT_COLORS.length - 2);
    const fraction = position - left;
    const channels = HEAT_COLORS[left].map((channel, i) =>
      Math.round(channel + (HEAT_COLORS[left + 1][i] - channel) * fraction));
    const ink = relativeLuminance(channels) >= 0.179 ? '#000' : '#fff';
    return [value, {fill:rgb(channels), ink}];
  }));
}

function heatAttributes(className, color) {
  if (!color) return `class="${className} heatZero"`;
  return `class="${className} heatActive" style="--heat-fill:${color.fill};--heat-ink:${color.ink}"`;
}

function calendarTime(milliseconds) {
  const seconds = Math.max(1, Math.round(milliseconds / 1000));
  if (seconds < 60) return `${seconds}秒`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}分`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours}时${minutes % 60}分` : `${hours}时`;
}

function hourlyHeatHTML(hourlyMs = []) {
  const colors = studyHeatColors(hourlyMs);
  return Array.from({length: 24}, (_, hour) => {
    const start = String(hour).padStart(2, '0') + ':00';
    const end = String(hour + 1).padStart(2, '0') + ':00';
    const amount = hourlyMs[hour] ?? 0;
    const duration = amount ? formatStudyTime(amount) : '0 分';
    return `<li ${heatAttributes("hourHeatCell", colors.get(amount))} title="${start}–${end} · ${duration}">
      <span>${start}</span><span class="heatCount">${amount ? duration.replaceAll(' ', '') : '—'}</span>
    </li>`;
  }).join('');
}

export function setupStudyStats({$, getLogs, getRounds, openRepeated}) {
  let today = dayKey();
  let selected = today;
  let month = selected.slice(0, 7);
  $('studyCalendarSpectrum').style.backgroundImage = gradient;
  $('studyHourSpectrum').style.backgroundImage = gradient;

  function render() {
    const current = dayKey();
    if (selected === today && today !== current) {
      selected = current;
      month = current.slice(0, 7);
    }
    today = current;
    const {daily, repeated} = summarizeStudy(getLogs(), Date.now(), getRounds());
    const date = daily.get(selected);
    const earliest = [...daily.keys()].sort()[0]?.slice(0, 7) ?? today.slice(0, 7);
    $('studyMonth').textContent = dateTitle(month);
    $('studyPrevious').disabled = month <= earliest;
    $('studyNext').disabled = month >= today.slice(0, 7);
    $('studyToday').disabled = selected === today;
    $('studySelected').textContent = selected === today ? '今天 · ' + dateTitle(selected) : dateTitle(selected);
    $('studyMinutes').textContent = date?.milliseconds ? formatStudyTime(date.milliseconds) : date?.attempts ? '未记录' : '0 分';
    $('studyPracticed').textContent = String(date?.practiced ?? 0);
    $('studyNew').textContent = String(date?.newWords ?? 0);
    $('studyReviewed').textContent = String(date?.reviewed ?? 0);
    $('studyModuleTimes').innerHTML = Object.entries(STUDY_MODULES).map(([module, label]) => {
      const amount = date?.moduleMs[module] ?? 0;
      return `<div><dt>${label}</dt><dd>${amount ? formatStudyTime(amount) : '—'}</dd></div>`;
    }).join('');
    $('studyHours').innerHTML = hourlyHeatHTML(date?.hourlyMs);
    $('studyHoursEmpty').hidden = Boolean(date?.milliseconds);
    $('studyRepeated').textContent = `查看反复错词本（${repeated.length}） →`;

    const days = calendarDays(month);
    const metric = $('studyHeatMetric').value === 'words' ? 'practiced' : 'milliseconds';
    const colors = studyHeatColors(days.map(key => daily.get(key)?.[metric] ?? 0));
    $('studyCalendar').innerHTML = days.map(key => {
      if (!key) return '<span aria-hidden="true"></span>';
      const entry = daily.get(key);
      const duration = entry?.milliseconds ?? 0;
      const day = Number(key.slice(8));
      if (key > today) return `<span class="heatFuture" aria-hidden="true">${day}</span>`;
      const badge = duration ? calendarTime(duration) : entry?.attempts ? '—' : '';
      const label = `${dateTitle(key)}，有效学习 ${duration ? formatStudyTime(duration) : entry?.attempts ? '未记录' : '0 分'}`;
      const color = colors.get(entry?.[metric]);
      return `<button type="button" ${heatAttributes("heatCell", color)} data-day="${key}"
        aria-label="${label}" aria-pressed="${key === selected}" title="${label}">
        <span>${day}</span>${badge ? `<span class="heatCount">${badge}</span>` : ''}</button>`;
    }).join('');
  }

  function moveMonth(offset) {
    month = shiftMonth(month, offset);
    selected = month + '-01';
    render();
  }

  $('studyHeatMetric').onchange = render;
  $('studyPrevious').onclick = () => moveMonth(-1);
  $('studyNext').onclick = () => moveMonth(1);
  $('studyRepeated').onclick = openRepeated;
  $('studyToday').onclick = () => {
    selected = dayKey();
    month = selected.slice(0, 7);
    render();
  };
  $('studyCalendar').onclick = event => {
    const button = event.target.closest('[data-day]');
    if (!button) return;
    selected = button.dataset.day;
    render();
    $('studyCalendar').querySelector(`[data-day="${selected}"]`)?.focus({preventScroll: true});
    $('studyDayDetails').scrollIntoView({block: 'nearest'});
  };
  return {render};
}
