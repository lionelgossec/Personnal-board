import { useEffect, useState } from 'react'
import { weekday } from './calendar'
import type { Place } from './types'

/** Prévisions Open-Meteo : gratuites, sans compte. Seules les coordonnées de la ville partent. */
export const WEATHER_KEY = 'mon-assistant-meteo'
const FRESH = 30 * 60_000

export type Sky = 'sun' | 'moon' | 'partly' | 'cloud' | 'fog' | 'rain' | 'snow' | 'storm'

export type Forecast = {
  utc_offset_seconds: number
  current: { temperature_2m: number; apparent_temperature: number; weather_code: number; wind_speed_10m: number; is_day: number }
  hourly: { time: string[]; temperature_2m: number[]; precipitation_probability: (number | null)[]; weather_code: number[]; is_day: number[] }
  daily: { time: string[]; weather_code: number[]; temperature_2m_min: number[]; temperature_2m_max: number[]; precipitation_probability_max: (number | null)[] }
}
export type Received = { at: number; forecast: Forecast }

/** Codes météo internationaux (WMO). */
export function sky(code: number, day = true): Sky {
  if (code <= 1) return day ? 'sun' : 'moon'
  if (code === 2) return day ? 'partly' : 'cloud'
  if (code === 3) return 'cloud'
  if (code <= 48) return 'fog'
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow'
  return code >= 95 ? 'storm' : 'rain'
}

export function skyName(code: number, day = true) {
  if (code <= 1) return day ? 'Ensoleillé' : 'Ciel dégagé'
  return { sun: '', moon: '', partly: 'Éclaircies', cloud: code === 2 ? 'Quelques nuages' : 'Nuageux', fog: 'Brouillard', rain: 'Pluie', snow: 'Neige', storm: 'Orage' }[sky(code, day)]
}

export const degrees = (n: number) => `${Math.round(n) || 0}°`

const wet = (code: number) => ['rain', 'snow', 'storm'].includes(sky(code))

/** L'heure qu'il est là-bas, sous la forme des prévisions : « 2027-01-05T10 ». */
const localHour = (f: Forecast, now: number) => new Date(now + f.utc_offset_seconds * 1000).toISOString().slice(0, 13)

/** Heure par heure à partir de maintenant, même si les prévisions datent un peu. */
export function hoursOf(f: Forecast, now = Date.now()) {
  const from = localHour(f, now)
  return f.hourly.time.map((time, i) => ({
    time, hour: `${Number(time.slice(11, 13))} h`, temperature: f.hourly.temperature_2m[i],
    code: f.hourly.weather_code[i], day: !!f.hourly.is_day[i], rain: f.hourly.precipitation_probability[i] ?? 0,
  })).filter((h) => h.time.slice(0, 13) >= from).slice(0, 24)
}

export function daysOf(f: Forecast, now = Date.now()) {
  const today = localHour(f, now).slice(0, 10)
  return f.daily.time.map((day, i) => ({
    day, name: day === today ? 'Aujourd’hui' : weekday(day), code: f.daily.weather_code[i],
    min: f.daily.temperature_2m_min[i], max: f.daily.temperature_2m_max[i], rain: f.daily.precipitation_probability_max[i] ?? 0,
  })).filter((d) => d.day >= today)
}

/** Ce qu'on veut savoir avant de sortir. */
export function rainNews(f: Forecast, now = Date.now()) {
  const what = (code: number) => ({ snow: 'Neige', storm: 'Orage' } as Partial<Record<Sky, string>>)[sky(code)] ?? 'Pluie'
  const hours = hoursOf(f, now)
  const next = hours.find((h) => h.rain >= 50 || (wet(h.code) && h.rain >= 30))
  if (!next) return 'Pas de pluie prévue dans les 24 h'
  if (next === hours[0]) return `${what(next.code)} en ce moment`
  const tomorrow = next.time.slice(0, 10) > localHour(f, now).slice(0, 10)
  return `${what(next.code)} ${tomorrow ? 'demain ' : ''}vers ${next.hour}`
}

async function ask<T>(url: string, params: Record<string, string>): Promise<T> {
  const response = await fetch(`${url}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error(`Open-Meteo : ${response.status}`)
  return response.json()
}

export type City = { id: number; name: string; latitude: number; longitude: number; admin1?: string; admin2?: string; country?: string }

export async function searchCity(name: string) {
  const { results } = await ask<{ results?: City[] }>('https://geocoding-api.open-meteo.com/v1/search', { name, count: '5', language: 'fr', format: 'json' })
  return results ?? []
}

function readAll(): Record<string, Received> {
  try {
    return JSON.parse(localStorage.getItem(WEATHER_KEY) ?? '{}')
  } catch {
    return {}
  }
}

const running = new Map<string, Promise<Received>>()

/** Une seule demande à la fois par lieu, gardée une demi-heure sur l'appareil. */
function receive(place: Place) {
  const already = running.get(place.id)
  if (already) return already
  const request = ask<Forecast>('https://api.open-meteo.com/v1/forecast', {
    latitude: String(place.latitude), longitude: String(place.longitude), timezone: 'auto', forecast_days: '7',
    current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,is_day',
    hourly: 'temperature_2m,precipitation_probability,weather_code,is_day',
    daily: 'weather_code,temperature_2m_min,temperature_2m_max,precipitation_probability_max',
  }).then((forecast) => {
    const received = { at: Date.now(), forecast }
    try {
      localStorage.setItem(WEATHER_KEY, JSON.stringify({ ...readAll(), [place.id]: received }))
    } catch {
      // Stockage plein ou refusé : la météo s'affiche, sans être gardée.
    }
    return received
  }).finally(() => running.delete(place.id))
  running.set(place.id, request)
  return request
}

export function useWeather(place: Place | undefined) {
  const [state, setState] = useState<{ id?: string; received?: Received; failed?: boolean }>({})
  const id = place?.id
  useEffect(() => {
    if (!place) return
    let gone = false
    const load = async () => {
      if (document.visibilityState !== 'visible') return
      const kept: Received | undefined = readAll()[place.id]
      if (kept) setState((s) => ({ id: place.id, received: kept, failed: s.id === place.id && s.failed }))
      if (kept && Date.now() - kept.at < FRESH) return
      try {
        const received = await receive(place)
        if (!gone) setState({ id: place.id, received })
      } catch (error) {
        console.error(error)
        if (!gone) setState({ id: place.id, received: kept, failed: true })
      }
    }
    void load()
    const timer = setInterval(load, 5 * 60_000)
    document.addEventListener('visibilitychange', load)
    window.addEventListener('online', load)
    return () => {
      gone = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
      window.removeEventListener('online', load)
    }
    // Le lieu ne change pas sans changer d'identifiant.
  }, [id])
  return state.id === id ? state : {}
}
