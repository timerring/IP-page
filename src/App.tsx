import { lazy } from 'react'
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import { useI18n } from './i18n'
import Home from './pages/Home'

const SplitTunnel = lazy(() => import('./pages/SplitTunnel'))
const Multi = lazy(() => import('./pages/Multi'))
const CdnNodes = lazy(() => import('./pages/CdnNodes'))
const DnsExit = lazy(() => import('./pages/DnsExit'))
const DnsCompare = lazy(() => import('./pages/DnsCompare'))
const Stun = lazy(() => import('./pages/Stun'))
const Query = lazy(() => import('./pages/Query'))
const IpCalc = lazy(() => import('./pages/IpCalc'))
const IpRanges = lazy(() => import('./pages/IpRanges'))
const MailCheck = lazy(() => import('./pages/MailCheck'))
const MailHeaders = lazy(() => import('./pages/MailHeaders'))
const Whois = lazy(() => import('./pages/Whois'))
const Certs = lazy(() => import('./pages/Certs'))
const AsnProfile = lazy(() => import('./pages/AsnProfile'))
const AdBlock = lazy(() => import('./pages/AdBlock'))
const Fingerprint = lazy(() => import('./pages/Fingerprint'))
const Latency = lazy(() => import('./pages/Latency'))
const MacLookup = lazy(() => import('./pages/MacLookup'))
const Outages = lazy(() => import('./pages/Outages'))
const Censorship = lazy(() => import('./pages/Censorship'))
const Headers = lazy(() => import('./pages/Headers'))
const CloudLatency = lazy(() => import('./pages/CloudLatency'))
const SpeedTest = lazy(() => import('./pages/SpeedTest'))
const Persona = lazy(() => import('./pages/Persona'))
const ConnSecurity = lazy(() => import('./pages/ConnSecurity'))
const LeakCheck = lazy(() => import('./pages/LeakCheck'))

function NotFound() {
  const { t } = useI18n()
  return (
    <div className="py-20 text-center">
      <div className="text-6xl font-bold text-gray-300">404</div>
      <p className="mt-4 text-gray-500">{t('notFound.text')}</p>
      <Link to="/" className="mt-6 inline-block rounded-lg border border-gray-200 px-4 py-2 text-sm hover:bg-gray-50">
        {t('notFound.back')}
      </Link>
    </div>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
          <Route element={<Layout />}>
            <Route index element={<Home />} />
            <Route path="split-tunnel" element={<SplitTunnel />} />
            <Route path="multi" element={<Multi />} />
            <Route path="cdn-node-lookup" element={<CdnNodes />} />
            <Route path="dns-exit-lookup" element={<DnsExit />} />
            <Route path="dns-compare" element={<DnsCompare />} />
            <Route path="stun" element={<Stun />} />
            <Route path="query" element={<Query />} />
            <Route path="ip-calc" element={<IpCalc />} />
            <Route path="ip-ranges" element={<IpRanges />} />
            <Route path="mac-lookup" element={<MacLookup />} />
            <Route path="mail-check" element={<MailCheck />} />
            <Route path="mail-headers" element={<MailHeaders />} />
            <Route path="whois" element={<Whois />} />
            <Route path="certs" element={<Certs />} />
            <Route path="asn" element={<AsnProfile />} />
            <Route path="adblock-test" element={<AdBlock />} />
            <Route path="fingerprint" element={<Fingerprint />} />
            <Route path="persona" element={<Persona />} />
            <Route path="leak-check" element={<LeakCheck />} />
            <Route path="connection-security" element={<ConnSecurity />} />
            <Route path="latency" element={<Latency />} />
            <Route path="cloud-latency" element={<CloudLatency />} />
            <Route path="speed-test" element={<SpeedTest />} />
            <Route path="outages" element={<Outages />} />
            <Route path="censorship" element={<Censorship />} />
            <Route path="headers" element={<Headers />} />
            <Route path="*" element={<NotFound />} />
          </Route>
      </Routes>
    </BrowserRouter>
  )
}
