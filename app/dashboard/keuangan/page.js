'use client'

import { useState, useEffect, useMemo } from 'react'
import { useSession } from 'next-auth/react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Badge } from '@/components/ui/badge'
import { toast } from 'sonner'
import {
  Plus, Search, Wallet, Loader2, Receipt, CreditCard,
  TrendingUp, ArrowUpRight, ArrowDownRight, DollarSign,
  ArrowLeft, CheckCircle, MessageCircle, RefreshCw,
  ShieldCheck, Sparkles, User, Calendar, Banknote, X, Pencil
} from 'lucide-react'

import {
  BULAN as bulanOptions,
  SPP_TARIF,
  getSPPTarif,
  getPeriode,
  cekKelayakan,
  isSamePeriode
} from '@/lib/billing'

const tahunOptions = ['2023', '2024', '2025', '2026']

// Metode pembayaran yang bisa dipilih admin saat konfirmasi bayar / catat pembayaran.
const metodeOptions = ['Cash', 'Dana', 'ShopeePay', 'BNI', 'BRI', 'BCA', 'BJB', 'Mandiri', 'GoPay']

// === LOGIKA n-1 (terpusat di lib/billing.js) ===
// Tagihan terbit setelah tanggal 1, untuk bulan SEBELUMNYA.
// Perhitungan memakai zona waktu WIB (Asia/Jakarta), bukan jam server/browser.
const periodeTagihan = getPeriode(new Date(), -1) // contoh: September 2026
const periodeBulanIni = getPeriode(new Date(), 0) // contoh: Oktober 2026
const bulanTagihan = periodeTagihan.bulan
const tahunTagihan = periodeTagihan.tahun

// Untuk default form (tetap pakai bulan berjalan agar fleksibel input manual)
const bulanSekarang = periodeBulanIni.bulan
const tahunSekarang = periodeBulanIni.tahun

export default function KeuanganPage() {
  const [activeTab, setActiveTab] = useState('tagihan')
  const [pembayaran, setPembayaran] = useState([])
  const [siswaList, setSiswaList] = useState([])
  const [payrollTotal, setPayrollTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [search, setSearch] = useState('')
  const [filterBulan, setFilterBulan] = useState('berjalan')
  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [bayarItem, setBayarItem] = useState(null)
  const [showPaySuccess, setShowPaySuccess] = useState(false)
  const [lastPaidItem, setLastPaidItem] = useState(null)
  const [editItem, setEditItem] = useState(null)
  const [editJumlah, setEditJumlah] = useState('')
  const [editPenuh, setEditPenuh] = useState(0)
  const { data: session } = useSession()
  const userRole = session?.user?.role || 'Admin'

  const [formData, setFormData] = useState({
    siswaId: '', namaSiswa: '', jenis: 'SPP',
    bulan: bulanSekarang, tahun: tahunSekarang,
    jumlah: '', status: 'lunas', keterangan: '', metode: ''
  })
  
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')

  const fetchPembayaran = async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/pembayaran?_t=${Date.now()}`, { cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP error! status: ${res.status}`)
      const data = await res.json()
      setPembayaran(Array.isArray(data) ? data : [])
    } catch (error) {
      console.error('Error fetching pembayaran:', error)
      toast.error('Gagal memuat data')
      setPembayaran([])
    } finally {
      setLoading(false)
    }
  }

  const fetchSiswa = async () => {
    try {
      const res = await fetch(`/api/siswa?_t=${Date.now()}`, { cache: 'no-store' })
      if (res.ok) {
        const data = await res.json()
        setSiswaList(Array.isArray(data) ? data : [])
        return Array.isArray(data) ? data : []
      }
    } catch (error) {
      console.error('Error fetching siswa:', error)
    }
    return []
  }

  // Pengeluaran disinkronkan dengan payroll (gaji pengajar) bulan berjalan.
  const fetchPayroll = async () => {
    const tahun = Math.floor(periodeTagihan.index / 12)
    const bulanIdx = periodeTagihan.index % 12
    const start = `${tahun}-${String(bulanIdx + 1).padStart(2, '0')}-01`
    const lastDay = new Date(tahun, bulanIdx + 1, 0).getDate()
    const end = `${tahun}-${String(bulanIdx + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
    try {
      const res = await fetch(`/api/payroll?startDate=${start}&endDate=${end}`, { cache: 'no-store' })
      if (res.ok) {
        const data = await res.json()
        const total = (Array.isArray(data) ? data : []).reduce((s, it) => s + (it.total_gaji || 0), 0)
        setPayrollTotal(total)
      }
    } catch (error) {
      console.error('Error fetching payroll:', error)
    }
  }

  // =============================================
  // GENERATE / RAPIKAN TAGIHAN SPP — DIPINDAH KE SERVER
  // =============================================
  // Sebelumnya pembuatan tagihan dijalankan di browser sehingga:
  //   - database bisa ditulis setiap kali halaman dibuka,
  //   - rawan duplikat bila dibuka di beberapa tab/perangkat,
  //   - filter status & tanggal siswa belum dinormalisasi.
  // Kini seluruh proses ditangani /api/pembayaran/generate (idempoten),
  // dengan aturan terpusat di lib/billing.js.
  const generateTagihan = async ({ silent = false } = {}) => {
    setGenerating(true)
    try {
      const res = await fetch('/api/pembayaran/generate', { method: 'POST' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Gagal menyiapkan tagihan')

      if (!silent) {
        if (data.dihapus?.bulanBerjalan > 0) {
          toast.info(`${data.dihapus.bulanBerjalan} tagihan bulan berjalan dihapus (aturan n-1)`)
        }
        if (data.dihapus?.tidakLayakAtauDuplikat > 0) {
          toast.info(`${data.dihapus.tidakLayakAtauDuplikat} tagihan tidak layak/duplikat dirapikan`)
        }
        if (data.dihapus?.duplikatSetelahLunas > 0) {
          toast.warning(`${data.dihapus.duplikatSetelahLunas} tagihan ganda dihapus (siswa sudah lunas)`)
        }
        if (data.dibuat > 0) {
          toast.info(`${data.dibuat} tagihan SPP ${data.periode} dibuat otomatis`)
        }
      }
      return data
    } catch (err) {
      console.error('generateTagihan error:', err)
      if (!silent) toast.error(err.message)
      return null
    } finally {
      setGenerating(false)
    }
  }

  useEffect(() => {
    const init = async () => {
      // Server yang merapikan + membuat tagihan (aman dipanggil berkali-kali).
      // Notifikasi hanya muncul kalau memang ada yang diubah, jadi tidak berisik.
      const hasil = await generateTagihan()
      // Transparansi: siswa yang TIDAK ditagih beserta alasannya
      if (hasil?.siswaDilewati?.length > 0) {
        console.warn('[tagihan] siswa tidak ditagih:', hasil.siswaDilewati)
      }
      await Promise.all([fetchSiswa(), fetchPembayaran(), fetchPayroll()])
    }
    init()
  }, [])

  // ============================================================
  // Tagihan pending yang SAH untuk periode n-1.
  // Satu sumber kebenaran untuk kartu ringkasan, daftar tagihan, dan
  // total "Tagihan Pending" — supaya angkanya selalu konsisten.
  // Aturan dari lib/billing.js: periode cocok + status siswa aktif
  // (tidak peka huruf besar/kecil) + tanggal masuk <= bulan tagihan.
  // ============================================================
  const tagihanPendingPeriode = useMemo(() => {
    return pembayaran.filter((p) => {
      if (p.status !== 'pending') return false
      if (p.jenis === 'Pengeluaran') return false
      if (!isSamePeriode(p, periodeTagihan)) return false
      const s = siswaList.find((sw) => sw.id === p.siswaId)
      if (!s) return false
      return cekKelayakan(s, periodeTagihan.index).layak
    })
  }, [pembayaran, siswaList])

  const filteredData = useMemo(() => {
    let data = pembayaran
    if (activeTab === 'spp') {
      data = pembayaran.filter(p => p.jenis !== 'Pengeluaran' && p.status === 'lunas')
      if (filterBulan === 'berjalan') {
        data = data.filter(p => isSamePeriode(p, periodeTagihan))
      } else if (filterBulan !== 'semua') {
        data = data.filter(p => String(p.bulan || '').trim().toLowerCase() === filterBulan)
      }
    } else if (activeTab === 'tagihan') {
      data = tagihanPendingPeriode
    } else if (activeTab === 'pengeluaran') {
      data = pembayaran.filter(p => p.jenis === 'Pengeluaran')
    }
    return data.filter(p => {
      const matchSearch = p.namaSiswa?.toLowerCase().includes(search.toLowerCase()) ||
                          p.jenis?.toLowerCase().includes(search.toLowerCase());
      
      let matchDate = true;
      if (p.createdAt) {
        const pDate = new Date(p.createdAt);
        pDate.setHours(0, 0, 0, 0);
        
        if (startDate) {
          const sDate = new Date(startDate);
          sDate.setHours(0, 0, 0, 0);
          if (pDate < sDate) matchDate = false;
        }
        if (endDate) {
          const eDate = new Date(endDate);
          eDate.setHours(23, 59, 59, 999);
          if (pDate > eDate) matchDate = false;
        }
      }

      return matchSearch && matchDate;
    })
  }, [pembayaran, activeTab, search, siswaList, startDate, endDate, tagihanPendingPeriode, filterBulan])

  const stats = useMemo(() => {
    const income = pembayaran
      .filter(p => p.jenis !== 'Pengeluaran' && p.status === 'lunas')
      .reduce((acc, curr) => acc + (curr.jumlah || 0), 0)
    const expense = pembayaran
      .filter(p => p.jenis === 'Pengeluaran')
      .reduce((acc, curr) => acc + (curr.jumlah || 0), 0)
    // ✅ Pakai daftar yang sudah tervalidasi (satu sumber kebenaran)
    const pending = tagihanPendingPeriode.reduce((acc, curr) => acc + (curr.jumlah || 0), 0)
    return { income, expense, pending, net: income - expense }
  }, [pembayaran, tagihanPendingPeriode])

  // Pemasukan SPP hanya untuk tagihan bulan berjalan (periode n-1).
  const incomeBulanBerjalan = useMemo(() => {
    return pembayaran
      .filter(p => p.jenis !== 'Pengeluaran' && p.status === 'lunas' && isSamePeriode(p, periodeTagihan))
      .reduce((acc, curr) => acc + (curr.jumlah || 0), 0)
  }, [pembayaran])

  // Saldo bersih bulan berjalan = Pemasukan SPP − Payroll (gaji) bulan berjalan.
  const netBulanBerjalan = incomeBulanBerjalan - payrollTotal

  const handleOpenDialog = () => {
    setFormData({
      siswaId: '', namaSiswa: '',
      jenis: activeTab === 'pengeluaran' ? 'Pengeluaran' : 'SPP',
      bulan: bulanSekarang, tahun: tahunSekarang,
      jumlah: '', status: activeTab === 'tagihan' ? 'pending' : 'lunas',
      keterangan: '', metode: ''
    })
    setBayarItem(null)
    setIsDialogOpen(true)
  }

  // ✅ Fungsi langsung proses pembayaran (tanpa dialog)
  const handleBayarLangsung = async (item) => {
    if (!confirm(`Konfirmasi pembayaran ${item.namaSiswa} sebesar ${formatCurrency(item.jumlah)}?`)) {
      return
    }

    setLoading(true)
    try {
      const res = await fetch(`/api/pembayaran?id=${item.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'lunas' })
      })

      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Terjadi kesalahan')

      toast.success(`Pembayaran ${item.namaSiswa} berhasil!`)

      // ✅ Debug: log semua ID untuk troubleshooting
      console.log('=== DEBUG PAYMENT ===')
      console.log('item.id:', item.id)
      console.log('item._id:', item._id)
      console.log('item:', item)

      // ✅ Langsung update state lokal agar card langsung berubah
      setPembayaran(prev => {
        const updated = prev.map(p => {
          const match = (p.id === item.id || p._id === item.id || p.id === item._id || p._id === item._id)
          console.log(`Checking p.id=${p.id}, p._id=${p._id} vs item.id=${item.id}, item._id=${item._id} => ${match}`)
          return match ? { ...p, status: 'lunas' } : p
        })
        console.log('Pending count after update:', updated.filter(p => p.status === 'pending').length)
        return updated
      })

    } catch (error) {
      toast.error(error.message)
    } finally {
      setLoading(false)
    }
  }

  const handleBayar = (item) => {
    setBayarItem(item)
    setFormData({
      siswaId: item.siswaId, namaSiswa: item.namaSiswa,
      jenis: item.jenis, bulan: item.bulan, tahun: item.tahun,
      jumlah: item.jumlah.toString(), status: 'lunas',
      keterangan: item.keterangan || '', metode: item.metode || ''
    })
    setIsDialogOpen(true)
  }

  // Tagihan Juli & Desember dihitung proporsional, sehingga jumlahnya bisa diedit admin.
  const isProrata = (p) => {
    const b = String(p.bulan || '').trim().toLowerCase()
    return b === 'juli' || b === 'desember'
  }

  const handleEditJumlah = (item) => {
    const siswa = siswaList.find(s => s.id === item.siswaId)
    const penuh = item.jumlahPenuh || (siswa?.kelas ? getSPPTarif(siswa.kelas) : item.jumlah)
    setEditItem(item)
    setEditJumlah(String(item.jumlah ?? ''))
    setEditPenuh(penuh)
  }

  const handleSaveEdit = async () => {
    if (!editItem) return
    setSubmitting(true)
    try {
      const res = await fetch(`/api/pembayaran?id=${editItem.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jumlah: parseInt(editJumlah) || 0 })
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Terjadi kesalahan')
      setPembayaran(prev => prev.map(p => (p.id === editItem.id ? { ...p, jumlah: parseInt(editJumlah) || 0 } : p)))
      toast.success('Jumlah tagihan diperbarui')
      setEditItem(null)
    } catch (error) {
      toast.error(error.message)
    } finally {
      setSubmitting(false)
    }
  }

  const handleSiswaChange = (value) => {
    const selectedSiswa = siswaList.find(s => s.id === value)
    if (selectedSiswa) {
      setFormData({
        ...formData,
        siswaId: value,
        namaSiswa: selectedSiswa.nama,
        jumlah: formData.jenis === 'SPP' ? getSPPTarif(selectedSiswa.kelas).toString() : formData.jumlah
      })
    }
  }

  const handleJenisChange = (val) => {
    const siswa = siswaList.find(s => s.id === formData.siswaId)
    setFormData({
      ...formData, jenis: val,
      jumlah: val === 'SPP' && siswa ? getSPPTarif(siswa.kelas).toString() : formData.jumlah
    })
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setSubmitting(true)
    try {
      let res
      if (bayarItem?.id) {
        // Optimistic update: immediately move item from pending→lunas in UI
        setPembayaran(prev => prev.map(p =>
          p.id === bayarItem.id ? { ...p, status: 'lunas', jumlah: parseInt(formData.jumlah) } : p
        ))

        res = await fetch(`/api/pembayaran?id=${bayarItem.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'lunas', jumlah: parseInt(formData.jumlah), metode: formData.metode })
        })
      } else {
        const payload = {
          ...formData,
          jumlah: parseInt(formData.jumlah),
          siswaId: formData.jenis === 'Pengeluaran' ? 'EXPENSE' : formData.siswaId,
          namaSiswa: formData.jenis === 'Pengeluaran' ? formData.keterangan : formData.namaSiswa
        }
        res = await fetch('/api/pembayaran', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        })
      }
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Terjadi kesalahan')

      if (bayarItem) {
        // Show beautiful success overlay
        setLastPaidItem(bayarItem)
        setIsDialogOpen(false)
        setBayarItem(null)
        setShowPaySuccess(true)
        setTimeout(() => setShowPaySuccess(false), 3000)
        toast.success(`✅ Pembayaran ${bayarItem.namaSiswa} berhasil dikonfirmasi!`, { duration: 4000 })
      } else {
        toast.success(formData.jenis === 'Pengeluaran' ? 'Pengeluaran berhasil dicatat' : 'Pembayaran berhasil ditambahkan')
        setIsDialogOpen(false)
        setBayarItem(null)
      }
      fetchPembayaran()
    } catch (error) {
      // Revert optimistic update on error
      if (bayarItem?.id) {
        setPembayaran(prev => prev.map(p =>
          p.id === bayarItem.id ? { ...p, status: 'pending' } : p
        ))
      }
      toast.error(error.message)
    } finally {
      setSubmitting(false)
    }
  }

  const formatCurrency = (amount) =>
    new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(amount)

  // ============================================================
  // KIRIM WA — ambil noWa dari siswaList berdasarkan siswaId
  // Format pesan bisa diubah sesuai kebutuhan
  // ============================================================
  const handleKirimWA = (item) => {
    const siswa = siswaList.find(s => s.id === item.siswaId)
    const noWa = (siswa?.noWa || siswa?.no_wa || siswa?.telepon || siswa?.nomorWa || '').replace(/[^0-9]/g, '')

    if (!noWa) {
      alert(`Nomor WA siswa "${item.namaSiswa}" belum tersedia di data siswa.`)
      return
    }

    // Nomor WA: ganti awalan 0 dengan 62
    const waNumber = noWa.startsWith('0') ? '62' + noWa.slice(1) : noWa

    // ======================================================
    // FORMAT SURAT TAGIHAN RESMI BIN BIMBEL
    // ======================================================
    const now = new Date()
    const tglSekarang = now.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
    const jamSekarang = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })

    const pesan = `*Bimbingan Belajar Bina Insan Nusantara*
*Informasi Administrasi Bimbel*
==========================
Yth. Bapak/Ibu Wali Murid,
Assalamualaikum Warahmatullahi Wabarakatuh,

Bapak/Ibu orang tua wali siswa BIN Bimbel, kami informasikan sehubungan telah berakhirnya kegiatan belajar mengajar untuk bulan ${item.bulan} ${item.tahun}.

Oleh karena itu, bagi yang masih ada kewajiban administrasi pendidikan dapat segera melunasinya dan bagi yang sudah kami mengucapkan terima kasih.

Berdasarkan data pada sistem keuangan hingga ${tglSekarang} Pukul: ${jamSekarang} WIB, kami sampaikan data tagihan hingga Bulan ${item.bulan} ${item.tahun}:

*Siswa:*
NIS      : ${siswa?.nis || '-'}
Nama  : ${item.namaSiswa}
Kelas   : ${siswa?.kelas || '-'}

Sebesar *${formatCurrency(item.jumlah)}*
----------------------------------
Pembayaran bisa dilakukan melalui transfer ke nomor rekening berikut:
- BRI           : 4454 0101 5235 508 - Nia Kurniawati
- BCA          : 6235 0636 91           - Nia Kurniawati
- BNI           : 1629 8263 12           - Nia Kurniawati
- BJB           : 0081 9531 7110 0    - Mujiyanto
- Mandiri    : 1770 0208 9202 9    - Mujiyanto
- Dana         : 0878 7107 9085       - Nia Kurniawati
- Gopay       : 0878 7107 9085       - Nia Kurniawati
- Shopee Pay : 0878 7107 9085    - Nia Kurniawati

Besar harapan kami Bapak/Ibu dapat menyelesaikan kewajiban administrasi. Terima kasih atas kerjasama dan perhatiannya.

*Informasi Hubungi:*
Nia Kurniawati. ST. : 0878 7107 9085
Slamet Irawan.         : 0895 4028 47670

Hormat kami,
Bag. Keuangan BIN Bimbel`


    const url = `https://wa.me/${waNumber}?text=${encodeURIComponent(pesan)}`
    window.open(url, '_blank')
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Button variant="ghost" size="icon" asChild className="h-8 w-8 -ml-2">
              <a href="/dashboard"><ArrowLeft className="h-4 w-4" /></a>
            </Button>
            <h1 className="text-2xl lg:text-3xl font-bold text-gray-900">Keuangan</h1>
          </div>
          <p className="text-gray-500">Kelola arus kas dan laporan keuangan</p>
          {generating && (
            <p className="text-xs text-blue-500 flex items-center gap-1 mt-1">
              <Loader2 className="w-3 h-3 animate-spin" /> Menyiapkan tagihan SPP {bulanTagihan} {tahunTagihan}...
            </p>
          )}
          <p className="text-xs text-gray-400 mt-1">
            Tagihan aktif: SPP <strong>{bulanTagihan} {tahunTagihan}</strong> (terbit otomatis setelah tgl 1)
          </p>
        </div>

        <div className="flex gap-2 items-center">
          <Button
            variant="outline"
            size="icon"
            onClick={fetchPembayaran}
            disabled={loading}
            title="Refresh data tagihan"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </Button>

          {activeTab !== 'laporan' && (
            <Button onClick={handleOpenDialog} className={
              activeTab === 'pengeluaran'
                ? 'bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700'
                : 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700'
            }>
              <Plus className="w-4 h-4 mr-2" />
              {activeTab === 'pengeluaran' ? 'Catat Pengeluaran' : 'Tambah Pembayaran'}
            </Button>
          )}
        </div>

        {/* ====== DIALOG TAMBAH PEMBAYARAN / PENGELUARAN (biasa) ====== */}
        <Dialog open={isDialogOpen && !bayarItem} onOpenChange={(open) => { if (!open) { setIsDialogOpen(false); setBayarItem(null) } }}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>
                {formData.jenis === 'Pengeluaran' ? 'Catat Pengeluaran' : 'Data Pembayaran'}
              </DialogTitle>
              <DialogDescription>
                {formData.jenis === 'Pengeluaran' ? 'Masukkan detail pengeluaran operasional' : 'Masukkan rincian pembayaran siswa'}
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-4">
              {formData.jenis !== 'Pengeluaran' ? (
                <div className="space-y-2">
                  <Label>Nama Siswa *</Label>
                  <Select value={formData.siswaId} onValueChange={handleSiswaChange}>
                    <SelectTrigger><SelectValue placeholder="Pilih siswa" /></SelectTrigger>
                    <SelectContent>
                      {siswaList.filter(s => (s.status || 'Aktif') === 'Aktif').map((s) => (
                        <SelectItem key={s.id} value={s.id}>{s.nama} - {s.kelas}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : (
                <div className="space-y-2">
                  <Label>Keterangan Pengeluaran *</Label>
                  <Input
                    placeholder="Contoh: Bayar Listrik, Gaji Tutor, Pembelian Spidol"
                    value={formData.keterangan}
                    onChange={(e) => setFormData({ ...formData, keterangan: e.target.value })}
                    required
                  />
                </div>
              )}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Bulan</Label>
                  <Select value={formData.bulan} onValueChange={(val) => setFormData({ ...formData, bulan: val })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{bulanOptions.map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Tahun</Label>
                  <Select value={formData.tahun} onValueChange={(val) => setFormData({ ...formData, tahun: val })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{tahunOptions.map(y => <SelectItem key={y} value={y}>{y}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-2">
                <Label>Jenis</Label>
                <Select value={formData.jenis} onValueChange={handleJenisChange}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {activeTab === 'pengeluaran' ? (
                      <SelectItem value="Pengeluaran">Pengeluaran Operasional</SelectItem>
                    ) : (
                      <>
                        <SelectItem value="SPP">SPP Bulanan</SelectItem>
                        <SelectItem value="Pendaftaran">Biaya Pendaftaran</SelectItem>
                        <SelectItem value="Buku">Buku & Modul</SelectItem>
                        <SelectItem value="Lainnya">Lainnya</SelectItem>
                      </>
                    )}
                  </SelectContent>
                </Select>
              </div>
              {formData.jenis === 'SPP' && (
                <div className="bg-blue-50 rounded-lg px-3 py-2 text-xs text-blue-700">
                  Tarif: SD Rp 200.000 · SMP Rp 250.000 · SMA Rp 250.000
                </div>
              )}
              <div className="space-y-2">
                <Label>Jumlah (Rp) *</Label>
                <Input
                  type="number"
                  value={formData.jumlah}
                  onChange={(e) => setFormData({ ...formData, jumlah: e.target.value })}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label>Metode Pembayaran</Label>
                <Select value={formData.metode} onValueChange={(val) => setFormData({ ...formData, metode: val })}>
                  <SelectTrigger><SelectValue placeholder="Pilih metode" /></SelectTrigger>
                  <SelectContent>
                    {metodeOptions.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Status</Label>
                <Select value={formData.status} onValueChange={(val) => setFormData({ ...formData, status: val })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="lunas">Lunas</SelectItem>
                    <SelectItem value="pending">Pending</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex gap-3 pt-4">
                <Button type="button" variant="outline" onClick={() => { setIsDialogOpen(false); setBayarItem(null) }} className="flex-1">Batal</Button>
                <Button type="submit" disabled={submitting} className="flex-1 bg-blue-600 text-white hover:bg-blue-700">
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Simpan'}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        {/* ====== DIALOG KONFIRMASI BAYAR — BEAUTIFUL ====== */}
        <Dialog open={isDialogOpen && !!bayarItem} onOpenChange={(open) => { if (!open) { setIsDialogOpen(false); setBayarItem(null) } }}>
          <DialogContent className="max-w-sm p-0 overflow-hidden border-0 shadow-2xl">
            {/* Gradient Header */}
            <div className="relative bg-gradient-to-br from-emerald-500 via-green-500 to-teal-600 px-6 pt-8 pb-6 text-white text-center">
              {/* Close button */}
              <button
                onClick={() => { setIsDialogOpen(false); setBayarItem(null) }}
                className="absolute top-3 right-3 p-1.5 rounded-full bg-white/20 hover:bg-white/30 transition-colors"
              >
                <X className="w-4 h-4 text-white" />
              </button>
              {/* Icon */}
              <div className="flex justify-center mb-3">
                <div className="relative">
                  <div className="w-20 h-20 rounded-full bg-white/20 flex items-center justify-center ring-4 ring-white/30 shadow-lg">
                    <ShieldCheck className="w-10 h-10 text-white" />
                  </div>
                  <div className="absolute -top-1 -right-1">
                    <Sparkles className="w-5 h-5 text-yellow-300 animate-pulse" />
                  </div>
                </div>
              </div>
              <h2 className="text-lg font-bold tracking-wide">Konfirmasi Pembayaran</h2>
              <p className="text-emerald-100 text-sm mt-1">Pastikan data berikut sudah benar</p>
            </div>

            {/* Info Card */}
            {bayarItem && (
              <div className="px-6 py-5 space-y-3 bg-white">
                <div className="space-y-2.5">
                  <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-xl">
                    <div className="w-8 h-8 rounded-lg bg-blue-100 flex items-center justify-center flex-shrink-0">
                      <User className="w-4 h-4 text-blue-600" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs text-gray-400 font-medium uppercase tracking-wide">Nama Siswa</p>
                      <p className="font-semibold text-gray-800 truncate">{bayarItem.namaSiswa}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-xl">
                    <div className="w-8 h-8 rounded-lg bg-purple-100 flex items-center justify-center flex-shrink-0">
                      <Calendar className="w-4 h-4 text-purple-600" />
                    </div>
                    <div className="flex-1">
                      <p className="text-xs text-gray-400 font-medium uppercase tracking-wide">Periode</p>
                      <p className="font-semibold text-gray-800">{bayarItem.bulan} {bayarItem.tahun}</p>
                    </div>
                    <span className="text-xs px-2 py-1 rounded-full bg-orange-100 text-orange-700 font-semibold border border-orange-200">SPP</span>
                  </div>

                  <div className="flex items-center gap-3 p-3.5 bg-emerald-50 rounded-xl border border-emerald-100">
                    <div className="w-8 h-8 rounded-lg bg-emerald-200 flex items-center justify-center flex-shrink-0">
                      <Banknote className="w-4 h-4 text-emerald-700" />
                    </div>
                    <div className="flex-1">
                      <p className="text-xs text-emerald-600 font-medium uppercase tracking-wide">Total Pembayaran</p>
                      <p className="font-bold text-emerald-700 text-lg">{formatCurrency(bayarItem.jumlah)}</p>
                    </div>
                  </div>
                </div>

                <p className="text-center text-xs text-gray-400 pt-1">
                  Klik <strong>Konfirmasi Bayar</strong> untuk menandai tagihan ini sebagai <span className="text-green-600 font-semibold">Lunas</span>
                </p>

                <div className="space-y-2">
                  <Label className="text-sm">Metode Pembayaran</Label>
                  <Select value={formData.metode} onValueChange={(val) => setFormData({ ...formData, metode: val })}>
                    <SelectTrigger><SelectValue placeholder="Pilih metode" /></SelectTrigger>
                    <SelectContent>
                      {metodeOptions.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>

                {/* Action Buttons */}
                <form onSubmit={handleSubmit} className="flex gap-3 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => { setIsDialogOpen(false); setBayarItem(null) }}
                    className="flex-1 border-red-200 text-red-600 hover:bg-red-50 hover:border-red-300"
                  >
                    <X className="w-4 h-4 mr-1.5" /> Batal
                  </Button>
                  <Button
                    type="submit"
                    disabled={submitting}
                    className="flex-1 bg-gradient-to-r from-emerald-500 to-green-600 hover:from-emerald-600 hover:to-green-700 text-white shadow-md shadow-emerald-200 transition-all active:scale-95"
                  >
                    {submitting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <><CheckCircle className="w-4 h-4 mr-1.5" /> Konfirmasi Bayar</>
                    )}
                  </Button>
                </form>
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* ====== DIALOG EDIT JUMLAH (TAGIHAN PROPORSIONAL JULI/DESEMBER) ====== */}
        <Dialog open={!!editItem} onOpenChange={(open) => { if (!open) setEditItem(null) }}>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle>Edit Jumlah Tagihan</DialogTitle>
              <DialogDescription>
                {editItem?.namaSiswa} — {editItem?.bulan} {editItem?.tahun}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              {editItem && editPenuh > 0 && editPenuh !== editItem.jumlah && (
                <div className="p-3 bg-gray-50 rounded-lg text-sm space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-gray-500">Nominal normal</span>
                    <span className="text-gray-500 line-through">{formatCurrency(editPenuh)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-500">Setelah proporsional</span>
                    <span className="font-semibold text-blue-700">{formatCurrency(editItem.jumlah)}</span>
                  </div>
                </div>
              )}
              <div className="space-y-2">
                <Label>Jumlah (Rp)</Label>
                <Input
                  type="number"
                  value={editJumlah}
                  onChange={(e) => setEditJumlah(e.target.value)}
                  placeholder="Masukkan jumlah"
                />
              </div>
            </div>
            <div className="flex gap-3 pt-2">
              <Button variant="outline" onClick={() => setEditItem(null)} className="flex-1">Batal</Button>
              <Button onClick={handleSaveEdit} disabled={submitting} className="flex-1 bg-blue-600 hover:bg-blue-700 text-white">
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Simpan'}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <Card onClick={() => setActiveTab('spp')} className={`border-0 shadow-md cursor-pointer transition-all ${activeTab === 'spp' ? 'ring-2 ring-blue-500 bg-blue-50' : 'hover:shadow-lg'}`}>
          <CardHeader>
            <div className="p-3 bg-blue-100 rounded-xl w-fit mb-2"><CreditCard className="w-6 h-6 text-blue-600" /></div>
            <CardTitle className="text-lg">Pemasukan SPP</CardTitle>
            <CardDescription>{formatCurrency(incomeBulanBerjalan)}</CardDescription>
          </CardHeader>
        </Card>
        <Card onClick={() => setActiveTab('tagihan')} className={`border-0 shadow-md cursor-pointer transition-all ${activeTab === 'tagihan' ? 'ring-2 ring-emerald-500 bg-emerald-50' : 'hover:shadow-lg'}`}>
          <CardHeader>
            <div className="p-3 bg-emerald-100 rounded-xl w-fit mb-2"><Receipt className="w-6 h-6 text-emerald-600" /></div>
            <CardTitle className="text-lg">Tagihan Pending</CardTitle>
            <CardDescription>
              {formatCurrency(stats.pending)}
              <span className="ml-2 text-emerald-600 font-semibold">
                ({tagihanPendingPeriode.length} siswa)
              </span>
            </CardDescription>
          </CardHeader>
        </Card>
        {userRole === 'Owner' && (
          <Card onClick={() => setActiveTab('laporan')} className={`border-0 shadow-md cursor-pointer transition-all ${activeTab === 'laporan' ? 'ring-2 ring-purple-500 bg-purple-50' : 'hover:shadow-lg'}`}>
            <CardHeader>
              <div className="p-3 bg-purple-100 rounded-xl w-fit mb-2"><TrendingUp className="w-6 h-6 text-purple-600" /></div>
              <CardTitle className="text-lg">Saldo Bersih</CardTitle>
              <CardDescription>{formatCurrency(netBulanBerjalan)}</CardDescription>
            </CardHeader>
          </Card>
        )}
        <Card onClick={() => setActiveTab('pengeluaran')} className={`border-0 shadow-md cursor-pointer transition-all ${activeTab === 'pengeluaran' ? 'ring-2 ring-amber-500 bg-amber-50' : 'hover:shadow-lg'}`}>
          <CardHeader>
            <div className="p-3 bg-amber-100 rounded-xl w-fit mb-2"><Wallet className="w-6 h-6 text-amber-600" /></div>
            <CardTitle className="text-lg">Pengeluaran</CardTitle>
            <CardDescription>{formatCurrency(payrollTotal)}</CardDescription>
          </CardHeader>
        </Card>
      </div>

      {/* Info Tarif SPP */}
      <div className="grid grid-cols-3 gap-3">
        {[
          { label: 'SPP SD', amount: SPP_TARIF.SD, color: 'blue' },
          { label: 'SPP SMP', amount: SPP_TARIF.SMP, color: 'indigo' },
          { label: 'SPP SMA', amount: SPP_TARIF.SMA, color: 'purple' },
        ].map(({ label, amount, color }) => (
          <div key={label} className={`bg-${color}-50 border border-${color}-100 rounded-xl p-3 text-center`}>
            <p className={`text-xs font-bold text-${color}-600 mb-1`}>{label}</p>
            <p className={`text-sm font-bold text-${color}-800`}>{formatCurrency(amount)}</p>
            <p className="text-xs text-gray-400">per bulan</p>
          </div>
        ))}
      </div>

      {/* Main Content */}
      {activeTab === 'laporan' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <Card>
            <CardHeader><CardTitle>Ringkasan Keuangan</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="flex justify-between items-center p-4 bg-green-50 rounded-lg">
                <div className="flex items-center gap-3"><ArrowUpRight className="text-green-600" /><span className="font-medium text-green-900">Total Pemasukan</span></div>
                <span className="font-bold text-green-700">{formatCurrency(stats.income)}</span>
              </div>
              <div className="flex justify-between items-center p-4 bg-red-50 rounded-lg">
                <div className="flex items-center gap-3"><ArrowDownRight className="text-red-600" /><span className="font-medium text-red-900">Total Pengeluaran</span></div>
                <span className="font-bold text-red-700">{formatCurrency(stats.expense)}</span>
              </div>
              <div className="flex justify-between items-center p-4 bg-blue-50 rounded-lg">
                <div className="flex items-center gap-3"><DollarSign className="text-blue-600" /><span className="font-medium text-blue-900">Saldo Akhir</span></div>
                <span className="font-bold text-blue-700">{formatCurrency(stats.net)}</span>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : (
        <Card className="border-0 shadow-md">
          <CardHeader>
            <div className="flex flex-col md:flex-row justify-between gap-4">
              <div>
                <CardTitle className="text-lg capitalize">
                  {activeTab === 'spp' ? 'Riwayat Pemasukan' :
                    activeTab === 'pengeluaran' ? 'Riwayat Pengeluaran' : 'Daftar Tagihan Pending'}
                </CardTitle>
                <CardDescription>{filteredData.length} data ditemukan</CardDescription>
              </div>
              <div className="flex flex-col md:flex-row gap-2 w-full md:w-auto">
                {activeTab === 'spp' && (
                  <Select value={filterBulan} onValueChange={setFilterBulan}>
                    <SelectTrigger className="w-full md:w-40 text-sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="berjalan">Bulan Berjalan</SelectItem>
                      <SelectItem value="semua">Semua Bulan</SelectItem>
                      {bulanOptions.map((b) => (
                        <SelectItem key={b} value={b.toLowerCase()}>{b}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <div className="flex items-center gap-2">
                  <Input 
                    type="date" 
                    value={startDate} 
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full md:w-36 text-sm"
                    title="Tanggal Mulai"
                  />
                  <span className="text-gray-400">-</span>
                  <Input 
                    type="date" 
                    value={endDate} 
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full md:w-36 text-sm"
                    title="Tanggal Akhir"
                  />
                </div>
                <div className="relative w-full md:w-64">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-4 h-4" />
                  <Input placeholder="Cari data..." value={search} onChange={(e) => setSearch(e.target.value)} className="pl-10" />
                </div>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="flex justify-center py-12"><Loader2 className="w-8 h-8 animate-spin text-blue-600" /></div>
            ) : filteredData.length === 0 ? (
              <div className="text-center py-12">
                <p className="text-gray-500">Tidak ada data untuk ditampilkan</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      {/* Kolom ini = tanggal tagihan DIBUAT, bukan tanggal periode.
                          Diberi nama "Tanggal Terbit" agar tidak bingung. */}
                      <TableHead title={activeTab === 'tagihan' ? 'Tanggal tagihan ini diterbitkan sistem' : undefined}>
                        {activeTab === 'tagihan' ? 'Tanggal Terbit' : 'Tanggal'}
                      </TableHead>
                      <TableHead>{activeTab === 'pengeluaran' ? 'Keterangan' : 'Nama Siswa'}</TableHead>
                      {activeTab !== 'pengeluaran' && <TableHead>Kelas</TableHead>}
                      <TableHead>Jenis</TableHead>
                      <TableHead>Periode</TableHead>
                      <TableHead>Jumlah</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Metode</TableHead>
                      {activeTab === 'tagihan' && <TableHead>Kirim WA</TableHead>}
                      {activeTab === 'tagihan' && <TableHead>Aksi</TableHead>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredData.map((p) => {
                      const siswa = siswaList.find(s => s.id === p.siswaId);
                      const kelasSiswa = siswa?.kelas || '-';
                      const jumlahPenuh = p.jumlahPenuh || (siswa?.kelas ? getSPPTarif(siswa.kelas) : null);
                      return (
                        <TableRow key={p.id}>
                          <TableCell className="text-gray-500">
                            {new Date(p.createdAt).toLocaleDateString('id-ID')}
                          </TableCell>
                          <TableCell className="font-medium">{p.namaSiswa}</TableCell>
                          {activeTab !== 'pengeluaran' && (
                            <TableCell>{kelasSiswa}</TableCell>
                          )}
                          <TableCell>{p.jenis}</TableCell>
                          <TableCell>{p.bulan} {p.tahun}</TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold">{formatCurrency(p.jumlah)}</span>
                              {isProrata(p) && (
                                <button
                                  onClick={() => handleEditJumlah(p)}
                                  title="Edit jumlah (proporsional)"
                                  className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-blue-500 hover:bg-blue-600 active:scale-95 transition-all shadow-sm"
                                >
                                  <Pencil className="w-3 h-3 text-white" />
                                </button>
                              )}
                            </div>
                            {isProrata(p) && jumlahPenuh && jumlahPenuh !== p.jumlah && (
                              <span className="block text-xs text-gray-400 line-through">
                                Normal: {formatCurrency(jumlahPenuh)}
                              </span>
                            )}
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant={p.status === 'lunas' ? 'default' : 'secondary'}
                              className={p.status === 'lunas' ? 'bg-green-600 hover:bg-green-700' : 'bg-orange-100 text-orange-700'}
                            >
                              {p.status}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            {p.metode ? (
                              <Badge variant="outline" className="text-gray-700 border-gray-300">{p.metode}</Badge>
                            ) : (
                              <span className="text-gray-400">-</span>
                            )}
                          </TableCell>
                          {activeTab === 'tagihan' && (
                            <TableCell>
                              <button
                                onClick={() => handleKirimWA(p)}
                                title={`Kirim tagihan ke WA ${p.namaSiswa}`}
                                className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-green-500 hover:bg-green-600 active:scale-95 transition-all shadow-sm"
                              >
                                <MessageCircle className="w-4 h-4 text-white" />
                              </button>
                            </TableCell>
                          )}
                          {activeTab === 'tagihan' && (
                            <TableCell>
                              <Button size="sm" onClick={() => handleBayar(p)} className="bg-green-600 hover:bg-green-700 text-white h-7 px-3 text-xs">
                                <CheckCircle className="w-3 h-3 mr-1" /> Bayar
                              </Button>
                            </TableCell>
                          )}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* ====== PAYMENT SUCCESS OVERLAY ====== */}
      {showPaySuccess && lastPaidItem && (
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/40 backdrop-blur-sm"
          style={{ animation: 'fadeIn 0.3s ease' }}
          onClick={() => setShowPaySuccess(false)}
        >
          <style>{`
            @keyframes fadeIn { from { opacity: 0 } to { opacity: 1 } }
            @keyframes scaleIn { from { opacity: 0; transform: scale(0.7) } to { opacity: 1; transform: scale(1) } }
            @keyframes checkDraw { from { stroke-dashoffset: 60 } to { stroke-dashoffset: 0 } }
            @keyframes ringPulse { 0%,100% { transform: scale(1); opacity:0.6 } 50% { transform: scale(1.15); opacity:0.2 } }
          `}</style>
          <div
            className="bg-white rounded-3xl shadow-2xl px-10 py-8 text-center max-w-xs w-full mx-4"
            style={{ animation: 'scaleIn 0.35s cubic-bezier(0.34, 1.56, 0.64, 1)' }}
            onClick={e => e.stopPropagation()}
          >
            {/* Animated ring + check */}
            <div className="flex justify-center mb-4 relative">
              <div
                className="absolute w-24 h-24 rounded-full bg-emerald-100"
                style={{ animation: 'ringPulse 1.5s ease-in-out infinite' }}
              />
              <div className="relative w-20 h-20 rounded-full bg-gradient-to-br from-emerald-400 to-green-500 flex items-center justify-center shadow-lg shadow-emerald-200">
                <svg viewBox="0 0 40 40" className="w-10 h-10">
                  <polyline
                    points="8,20 16,28 32,12"
                    fill="none"
                    stroke="white"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray="60"
                    style={{ animation: 'checkDraw 0.5s ease 0.2s forwards', strokeDashoffset: 60 }}
                  />
                </svg>
              </div>
            </div>
            <h3 className="text-xl font-bold text-gray-800 mb-1">Pembayaran Berhasil!</h3>
            <p className="text-gray-500 text-sm mb-3">{lastPaidItem.namaSiswa}</p>
            <div className="inline-flex items-center gap-1.5 bg-emerald-50 border border-emerald-100 rounded-xl px-4 py-2">
              <Banknote className="w-4 h-4 text-emerald-600" />
              <span className="font-bold text-emerald-700 text-base">{formatCurrency(lastPaidItem.jumlah)}</span>
            </div>
            <p className="text-xs text-gray-400 mt-3">SPP {lastPaidItem.bulan} {lastPaidItem.tahun} · <span className="text-green-600 font-medium">Lunas ✓</span></p>
            <p className="text-xs text-gray-300 mt-3">Klik di mana saja untuk menutup</p>
          </div>
        </div>
      )}
    </div>
  )
}
