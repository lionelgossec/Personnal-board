import { useEffect, useState } from 'react'
import { useHome } from '../lib/store'
import type { Place } from '../lib/types'
import { daysOf, degrees, hoursOf, millimetres, rainNews, rainTotal, searchCity, sky, skyName, useWeather, type City } from '../lib/weather'
import { Icon } from '../ui/Icon'
import { Sheet } from '../ui/Sheet'

/** Le lieu de l'accueil d'abord : le dernier choisi, sinon le premier ajouté. */
const ordered = (places: Place[]) => [...places].sort((a, b) =>
  (b.pinned_at ?? '').localeCompare(a.pinned_at ?? '') || a.created_at.localeCompare(b.created_at))
const percent = (rain: number) => (rain >= 20 ? `${rain} %` : '')
/** La quantité d'eau accompagne un risque affiché, jamais un jour annoncé sec. */
const amount = (h: { rain: number; water: number }) => (percent(h.rain) && millimetres(h.water))

export function WeatherTile() {
  const place = ordered(useHome().places)[0]
  const { received, failed } = useWeather(place)
  const now = received?.forecast.current
  return (
    <a className="tile" href="#/meteo">
      <Icon name={now ? sky(now.weather_code, !!now.is_day) : 'partly'} size={20} />
      <span>Météo{place && `, ${place.name}`}</span>
      <strong>{!place ? 'Choisir un lieu' : now ? `${degrees(now.temperature_2m)}, ${skyName(now.weather_code, !!now.is_day).toLowerCase()}` : failed ? 'Indisponible' : '…'}</strong>
      {received && <span className="plain">{failed ? `Reçue à ${clock(received.at)}` : [rainNews(received.forecast), rainTotal(received.forecast)].filter(Boolean).join(', ')}</span>}
    </a>
  )
}

const clock = (at: number) => new Date(at).toLocaleString('fr-FR', {
  hour: '2-digit', minute: '2-digit', ...(Date.now() - at > 12 * 3_600_000 && { day: 'numeric', month: 'long' }),
})

export function Weather() {
  const { places: all, me, online, loaded } = useHome()
  const places = ordered(all)
  const [chosen, setChosen] = useState<string | null>(null)
  const [managing, setManaging] = useState(false)
  const place = places.find((p) => p.id === chosen) ?? places[0]
  const { received, failed } = useWeather(place)
  const f = received?.forecast
  const total = f && rainTotal(f)
  return (
    <>
      {places.length > 1 && (
        <div className="chips" role="group" aria-label="Choisir un lieu">
          {places.map((p) => <button key={p.id} aria-pressed={p === place} onClick={() => setChosen(p.id)}>{p.name}</button>)}
        </div>
      )}
      {!place && <p className="empty">{loaded ? 'Aucun lieu pour l’instant.' : 'Chargement…'}</p>}
      {place && failed && (
        <div className="offline" role="alert">
          <p><b>Météo indisponible.</b> {received ? `Voici les prévisions reçues à ${clock(received.at)}.` : 'Nouvel essai dans quelques minutes.'}</p>
        </div>
      )}
      {place && !f && !failed && <p className="empty">Chargement des prévisions…</p>}
      {place && f && (
        <>
          <section className="current">
            <Icon name={sky(f.current.weather_code, !!f.current.is_day)} size={60} />
            <div>
              {places.length === 1 && <h2>{place.name}</h2>}
              <strong>{degrees(f.current.temperature_2m)}</strong>
              <p><b>{skyName(f.current.weather_code, !!f.current.is_day)}</b></p>
              <p>Ressenti {degrees(f.current.apparent_temperature)}, vent {Math.round(f.current.wind_speed_10m)} km/h</p>
            </div>
          </section>
          <section className="card">
            <h2>{rainNews(f)}</h2>
            {total && <p className="hint">{total} d’eau prévus dans les 24 h</p>}
            <ul className="hours" tabIndex={0} aria-label="Heure par heure">
              {hoursOf(f).map((h) => (
                <li key={h.time}>
                  <span className="meta">{h.hour}</span>
                  <span role="img" aria-label={skyName(h.code, h.day)}><Icon name={sky(h.code, h.day)} size={26} /></span>
                  <b>{degrees(h.temperature)}</b>
                  <span className="rain">{percent(h.rain)}</span>
                  <span className="water">{amount(h)}</span>
                </li>
              ))}
            </ul>
          </section>
          <section className="card">
            <h2>7 jours</h2>
            <ul className="rows forecast">
              {daysOf(f).map((d) => (
                <li key={d.day}>
                  <span className="label">{d.name}</span>
                  <span role="img" aria-label={skyName(d.code)}><Icon name={sky(d.code)} size={26} /></span>
                  <span className="rain">{percent(d.rain) && `Pluie ${percent(d.rain)}`}{amount(d) && <span className="water">{amount(d)}</span>}</span>
                  <span className="low">{degrees(d.min)}</span>
                  <b>{degrees(d.max)}</b>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
      {me.role !== 'kiosk' && online && loaded && <button className="soft" onClick={() => setManaging(true)}>{places.length ? 'Gérer mes lieux' : 'Ajouter un lieu'}</button>}
      <p className="hint">Prévisions : <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a>, licence CC BY 4.0.</p>
      {managing && <Places places={places} onAdded={setChosen} onClose={() => setManaging(false)} />}
    </>
  )
}

function Places({ places, onAdded, onClose }: { places: Place[]; onAdded: (id: string) => void; onClose: () => void }) {
  const { addPlace, pinPlace, dropPlace, say } = useHome()
  const [name, setName] = useState('')
  const [cities, setCities] = useState<City[] | null>(null)
  const [failed, setFailed] = useState(false)
  const wanted = name.trim()

  useEffect(() => {
    setCities(null)
    setFailed(false)
    if (wanted.length < 2) return
    let gone = false
    const timer = setTimeout(() => {
      searchCity(wanted).then((found) => !gone && setCities(found), (error) => {
        console.error(error)
        if (!gone) setFailed(true)
      })
    }, 350)
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [wanted])

  async function add(city: City) {
    setName('')
    const id = await addPlace(city)
    if (!id) return
    onAdded(id)
    say(`${city.name} ajouté`)
  }

  return (
    <Sheet title="Mes lieux" onClose={onClose} guard={false}>
      {places.length > 0 && (
        <ul className="card rows plain">
          {places.map((p, i) => (
            <li key={p.id}>
              <span className="label">{p.name}</span>
              {i === 0
                ? <span className="who">Accueil</span>
                : <button className="quiet small" aria-label={`Mettre ${p.name} sur l’accueil`} onClick={() => pinPlace(p.id)}>Sur l’accueil</button>}
              <button className="quiet small" aria-label={`Retirer ${p.name}`} onClick={() => dropPlace(p.id)}>Retirer</button>
            </li>
          ))}
        </ul>
      )}
      <label>Ajouter une ville<input value={name} maxLength={80} autoComplete="off" placeholder="Nom de la commune" onChange={(e) => setName(e.target.value)} /></label>
      {cities && (cities.length ? (
        <ul className="card rows">
          {cities.map((c) => (
            <li key={c.id}><button className="row" onClick={() => add(c)}>
              <span className="label">{c.name}<span className="due">{[c.admin2 ?? c.admin1, c.country].filter(Boolean).join(', ')}</span></span>
            </button></li>
          ))}
        </ul>
      ) : <p className="empty">Aucune ville trouvée à ce nom.</p>)}
      {failed && <p className="error" role="alert">La recherche ne répond pas, réessaie dans un instant.</p>}
      <button className="primary big" onClick={onClose}>Terminé</button>
    </Sheet>
  )
}
