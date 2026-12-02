import React, { useState } from 'react';
import {
  X,
  Calendar,
  Clock,
  CheckCircle,
  AlertTriangle,
  MessageCircle,
  Sparkles,
  Info,
  ChevronRight,
  Plus,
  Bike as BikeIcon,
  Phone,
  Timer,
  Check
} from 'lucide-react';
import { Bike } from '../types';
import { useApp } from '../context/AppContext';
import {
  checkCustomTimeCollision,
  getUpcomingDates,
  getTodayDateStr,
  getSessionForTime,
  getOperatingHoursForSession,
  isPastHourToday,
  BookingTimeSession,
  MAX_BOOKING_START_TIME,
  OPERATING_START_MINUTES
} from '../utils/scheduleUtils';
import { formatRupiah, formatDateIndo } from '../utils/formatters';
import { getDateRateInfo } from '../utils/pricingUtils';
import { ADMIN_WHATSAPP_NUMBER } from '../utils/whatsapp';

interface CinemaScheduleModalProps {
  bike: Bike;
  initialDate?: string;
  onClose: () => void;
  onAdminInputDirect?: (
    bike: Bike,
    date: string,
    startTime: string,
    customerName?: string,
    customerPhone?: string
  ) => void;
}

export const CinemaScheduleModal: React.FC<CinemaScheduleModalProps> = ({
  bike,
  initialDate,
  onClose,
  onAdminInputDirect,
}) => {
  const { bookings, currentRole, addBooking } = useApp();
  const isCustomer = currentRole === 'customer';

  const todayStr = getTodayDateStr();

  // Input waktu bebas (default hari ini, dilarang tanggal kemarin)
  const [selectedDate, setSelectedDate] = useState(() => {
    return initialDate && initialDate >= todayStr ? initialDate : todayStr;
  });

  // Tentukan jam mulai awal yang belum lewat untuk hari ini (Order 06:00 s/d 21:00 WIB, Tutup 23:00)
  const getInitialStartTime = () => {
    const now = new Date();
    const curH = now.getHours();
    if (selectedDate === todayStr) {
      const nextH = Math.min(Math.max(curH + 1, 6), 21);
      return `${String(nextH).padStart(2, '0')}:00`;
    }
    return '06:00';
  };

  const [selectedTimeSession, setSelectedTimeSession] = useState<BookingTimeSession>(() => {
    return getSessionForTime(getInitialStartTime());
  });
  const [startTime, setStartTime] = useState(getInitialStartTime);
  const sessionHours = getOperatingHoursForSession(selectedTimeSession);

  // Customer info for quick WhatsApp booking
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');

  const upcomingDates = getUpcomingDates(todayStr, 7);

  // Cek ketersediaan real-time. Durasi baru diketahui setelah unit dikembalikan.
  const { isAvailable, conflictingBooking, conflictReason, nextBooking, bookedList } = checkCustomTimeCollision(
    bike.id,
    selectedDate,
    startTime,
    startTime,
    bookings,
    bike
  );

  // Tarif ditampilkan sebagai acuan; total dihitung saat pengembalian.
  const rateInfo = getDateRateInfo(selectedDate);

  // Handle WhatsApp Submission & Automatic Pending Booking Creation
  const handleSendToWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAvailable) {
      alert(`Transaksi dilarang: ${conflictReason || 'Jam yang Anda pilih bentrok atau unit sepeda masih di jalan. Silakan pilih jam kosong lain.'}`);
      return;
    }
    if (!customerName.trim()) {
      alert('Mohon masukkan nama Anda terlebih dahulu.');
      return;
    }
    if (!customerPhone.trim()) {
      alert('Masukkan nomor WhatsApp aktif pelanggan sebelum memesan.');
      return;
    }
    try {
      // Otomatis simpan pesanan customer ke TiDB dengan status 'pending' (Menunggu ACC Admin)
      const newBook = await addBooking({
        bikeId: bike.id,
        bikeName: bike.name,
        bikeImage: bike.imageUrl,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim() || '-',
        startDate: selectedDate,
        startTime,
        endDate: selectedDate,
        endTime: '',
        bookingSession: getSessionForTime(startTime) === 'pagi' ? 'pagi' : 'siang',
        totalPrice: 0,
        depositAmount: bike.depositRequired || 0,
        status: 'pending', // Menunggu ACC Admin (Admin tinggal klik ACC, tidak perlu input manual!)
        paymentMethod: 'bayar_nanti',
        paymentStatus: 'belum_lunas',
        notes: 'Pemesanan cepat via Cek Jam (Menunggu ACC Admin)',
        handoverBy: 'Menunggu ACC Admin',
      });

      const message = [
        `Halo Admin Kravent Bike! Saya ingin booking sewa sepeda:`,
        `• Kode Booking: *${newBook.bookingCode}*`,
        `• Unit Sepeda: *${bike.name}* (${bike.licenseNumber})`,
        `• Tanggal Sewa: *${formatDateIndo(selectedDate)}*`,
        `• Jam Mulai: *${startTime} WIB*`,
        ...(nextBooking ? [`• Batas kembali: *sebelum ${nextBooking.startTime} WIB* (jadwal booking berikutnya)`] : []),
        `• Nama Pemesan: ${customerName}`,
        customerPhone ? `• No WhatsApp: ${customerPhone}` : '',
        `• Pembayaran: *Bayar di Akhir (Saat Pengembalian Sepeda)*`,
        ``,
        `Pesanan sudah otomatis masuk ke sistem Kravent Bike dengan kode *${newBook.bookingCode}*. Mohon untuk di-ACC oleh Admin. Terima kasih!`
      ].filter(Boolean).join('\n');

      const whatsappUrl = `https://wa.me/${ADMIN_WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
      window.open(whatsappUrl, '_blank');
      alert(`✅ Pesanan Anda berhasil disimpan ke sistem dengan kode ${newBook.bookingCode} & diteruskan ke WhatsApp Admin! Mohon tunggu konfirmasi (ACC) dari Admin.`);
      onClose();
    } catch (err) {
      console.error('Error saving pending booking:', err);
      alert('Gagal mengirim pesanan: ' + (err instanceof Error ? err.message : String(err)));
    }
  };

  // Timeline jam operasional harian (06:00 s/d 23:00)
  const timelineHours = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23];

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-3xl max-w-2xl w-full shadow-2xl overflow-hidden my-auto border border-slate-200 flex flex-col max-h-[94vh]">
        {/* Top Header */}
        <div className="bg-slate-900 text-white px-5 sm:px-6 py-4 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500 text-slate-950 flex items-center justify-center font-bold shadow-md">
              <BikeIcon className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-emerald-400 text-slate-950 uppercase tracking-wider">
                  Alur Booking
                </span>
                <span className="text-xs text-slate-400 font-mono">{bike.licenseNumber}</span>
              </div>
              <h3 className="font-extrabold text-base text-white mt-0.5">
                Pilih Tanggal & Jam Sewa Sepeda
              </h3>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Step-by-Step Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-6">
          {/* ======================================================== */}
          {/* LANGKAH 1: SEPEDA YANG DIPILIH                            */}
          {/* ======================================================== */}
          <div className="space-y-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center text-[11px] font-bold">
                1
              </span>
              Sepeda yang Dipilih:
            </span>

            <div className="flex items-center gap-3 p-3 bg-slate-50 border border-slate-200 rounded-2xl">
              <img
                src={bike.imageUrl}
                alt={bike.name}
                className="w-16 h-16 rounded-xl object-cover border border-slate-200 shrink-0"
              />
              <div className="flex-1">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono font-bold text-slate-600 bg-white px-2 py-0.5 rounded border border-slate-200">
                    {bike.licenseNumber}
                  </span>
                  {!isCustomer ? (
                    <span className="text-xs font-extrabold text-emerald-700">
                      {formatRupiah(bike.pricePerHour)}/jam
                    </span>
                  ) : (
                    <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded">
                      Unit Siap Gowes
                    </span>
                  )}
                </div>
                <h4 className="font-extrabold text-slate-900 text-sm mt-0.5">{bike.name}</h4>
                <p className="text-[11px] text-slate-500">{bike.gearSystem} • {bike.frameSize}</p>
              </div>
            </div>
          </div>

          {/* ======================================================== */}
          {/* LANGKAH 2: PILIH TANGGAL BERAPA                           */}
          {/* ======================================================== */}
          <div className="space-y-2 pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center text-[11px] font-bold">
                  2
                </span>
                Pilih Tanggal Berapa:
              </span>
              <input
                type="date"
                min={todayStr}
                value={selectedDate}
                onChange={e => {
                  const val = e.target.value;
                  if (val && val < todayStr) {
                    alert('Tanggal kemarin tidak dapat dipilih. Silakan pilih hari ini atau tanggal selanjutnya.');
                    setSelectedDate(todayStr);
                    return;
                  }
                  setSelectedDate(val);
                }}
                className="text-xs font-semibold px-2.5 py-1 border border-slate-300 rounded-lg bg-white focus:outline-emerald-500"
              />
            </div>

            <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
              {upcomingDates.map(item => {
                const isActive = selectedDate === item.dateStr;
                const itemRate = getDateRateInfo(item.dateStr);
                return (
                  <button
                    key={item.dateStr}
                    type="button"
                    onClick={() => setSelectedDate(item.dateStr)}
                    className={`flex flex-col items-center justify-center py-2 px-3.5 rounded-2xl border transition-all shrink-0 cursor-pointer ${
                      isActive
                        ? 'bg-slate-900 text-white border-slate-900 shadow-md font-bold scale-[1.02]'
                        : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    <span className="text-[10px] uppercase font-bold tracking-wider opacity-70">
                      {item.dayName}
                    </span>
                    <span className="text-base font-extrabold">{item.dayNum}</span>
                    <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded mt-0.5 ${
                      isActive
                        ? 'bg-amber-400 text-slate-950'
                        : itemRate.category === 'weekday'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}>
                      {itemRate.ratePerHour === 8000 ? '8rb/jam' : '10rb/jam'}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* PEMBERITAHUAN TARIF SESUAI TANGGAL DIPILIH */}
            <div className={`p-3 rounded-2xl border flex items-center justify-between text-xs ${rateInfo.badgeBg} ${rateInfo.badgeBorder}`}>
              <div className="flex items-center gap-2.5">
                <span className="text-xl">
                  {rateInfo.category === 'weekday' ? '🌿' : rateInfo.category === 'holiday' ? '🎉' : '🔥'}
                </span>
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className={`font-extrabold text-xs ${rateInfo.badgeText}`}>{rateInfo.label}</span>
                    <span className={`text-[10px] font-extrabold px-1.5 py-0.2 rounded ${
                      rateInfo.category === 'weekday' ? 'bg-emerald-200 text-emerald-900' : 'bg-amber-200 text-amber-900'
                    }`}>
                      {rateInfo.category === 'weekday' ? 'Tarif Hari Biasa' : 'Tarif Weekend / Libur'}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-600 block mt-0.5">
                    {rateInfo.description} (Diberitahukan otomatis di sini)
                  </span>
                </div>
              </div>

              <div className="text-right pl-2">
                <span className={`text-base font-black ${rateInfo.badgeText} block`}>
                  {formatRupiah(rateInfo.ratePerHour)}
                </span>
                <span className="text-[10px] text-slate-500">/jam</span>
              </div>
            </div>
          </div>

          {/* ======================================================== */}
          {/* LANGKAH 3: PILIH JAMNYA (INPUT JAM MULAI & DURASI)       */}
          {/* ======================================================== */}
          <div className="space-y-3 pt-2 border-t border-slate-100">
            <div>
              <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center text-[11px] font-bold">
                  3
                </span>
                Pilih Jamnya:
              </span>
              <p className="text-xs text-slate-500 mt-0.5">
                Tentukan jam mulai ambil sepeda dan berapa jam durasinya.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
              {/* Jam Mulai */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Jam Mulai Ambil
                </label>
                <input
                  type="time"
                  min="06:00"
                  max={MAX_BOOKING_START_TIME}
                  value={startTime}
                  onChange={e => {
                    let val = e.target.value;
                    if (val && val < '06:00') val = '06:00';
                    if (val && val > MAX_BOOKING_START_TIME) val = MAX_BOOKING_START_TIME;
                    setStartTime(val);
                  }}
                  className="w-full text-base sm:text-xs font-bold px-3.5 py-2.5 sm:py-2 border border-slate-300 rounded-xl bg-white focus:outline-emerald-500 font-mono"
                  required
                />
              </div>

              {/* Biaya dihitung berdasarkan waktu pengembalian aktual */}
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  Penghitungan Biaya
                </label>
                <div className="w-full text-xs font-bold px-3 py-2 border border-slate-200 rounded-xl bg-white text-slate-800">
                  Tarif {formatRupiah(rateInfo.ratePerHour)} per jam, dihitung proporsional per menit saat sepeda kembali.
                </div>
              </div>
            </div>

            {/* Quick Hour Selection Buttons (Order 06:00 - 21:00 WIB) */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[10px] text-slate-500 font-bold shrink-0">
                  Sesi Jam Order:
                </span>
                <span className="text-[10px] text-emerald-700 font-extrabold font-mono">
                  Terpilih: {startTime} WIB
                </span>
              </div>

              <div className="flex items-center bg-slate-100 p-1 rounded-xl text-[11px] gap-1">
                {(['pagi', 'sore'] as BookingTimeSession[]).map(session => (
                  <button
                    key={session}
                    type="button"
                    onClick={() => {
                      const nextSession = session;
                      const nextHours = getOperatingHoursForSession(nextSession);
                      const nextTime = nextHours.find(t => !isPastHourToday(selectedDate, t)) || nextHours[0];
                      setSelectedTimeSession(nextSession);
                      setStartTime(nextTime);
                    }}
                    className={`flex-1 px-2.5 py-1.5 rounded-lg font-bold transition-all ${
                      selectedTimeSession === session ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {session === 'pagi' ? 'Pagi (06:00 - 12:00)' : 'Sore (13:00 - 21:00)'}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-1.5 scrollbar-none text-[11px]">
                {sessionHours.map(t => {
                  const isPast = isPastHourToday(selectedDate, t);
                  return (
                    <button
                      key={t}
                      type="button"
                      disabled={isPast}
                      onClick={() => {
                        setSelectedTimeSession(getSessionForTime(t));
                        setStartTime(t);
                      }}
                      title={isPast ? 'Jam ini sudah lewat untuk hari ini' : `Pilih jam ${t} WIB`}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold font-mono transition-all shrink-0 ${
                        isPast
                          ? 'bg-slate-100 text-slate-300 border-slate-200 cursor-not-allowed line-through opacity-50'
                          : startTime.slice(0, 2) === t.slice(0, 2)
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs scale-105 cursor-pointer'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100 cursor-pointer'
                      }`}
                    >
                      {t}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-slate-500 font-bold shrink-0">Pilih menit:</span>
                <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
                  {OPERATING_START_MINUTES.map(minute => {
                    const hour = startTime.slice(0, 2);
                    const minuteTime = `${hour}:${minute}`;
                    const isPast = isPastHourToday(selectedDate, minuteTime);
                    const isAfterMax = minuteTime > MAX_BOOKING_START_TIME;
                    const isSelected = startTime === minuteTime;
                    const isDisabled = isPast || isAfterMax;
                    return (
                      <button
                        key={minute}
                        type="button"
                        disabled={isDisabled}
                        onClick={() => setStartTime(minuteTime)}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold font-mono transition-all shrink-0 ${
                          isDisabled
                            ? 'bg-slate-100 text-slate-300 border-slate-200 cursor-not-allowed line-through'
                            : isSelected
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-400'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        :{minute}
                      </button>
                    );
                  })}
                </div>
              </div>
              {selectedDate === todayStr && (
                <p className="text-[10px] text-slate-500 italic">
                  * Jam yang telah lewat pada hari ini otomatis dinonaktifkan (coret).
                </p>
              )}
            </div>

            {/* STATUS JADWAL TERISI / KOSONG PADA TANGGAL INI */}
            {bookedList.length > 0 ? (
              <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl space-y-2">
                <span className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                  Jadwal Booking Sesi {selectedTimeSession === 'pagi' ? 'Pagi' : 'Sore'} pada {formatDateIndo(selectedDate)}:
                </span>
                <div className="flex flex-wrap gap-2">
                  {bookedList.map((b, idx) => (
                    <span
                      key={idx}
                      className="px-2.5 py-1 rounded-xl bg-white border border-rose-200 text-rose-700 font-mono text-xs font-bold flex items-center gap-1.5 shadow-2xs"
                    >
                      <span className="w-2 h-2 rounded-full bg-rose-500"></span>
                      {b.startDate < selectedDate && `${formatDateIndo(b.startDate)} • `}
                      Mulai {b.startTime} WIB (hingga pengembalian)
                    </span>
                  ))}
                </div>
                <p className="text-[11px] text-amber-800">
                  Booking di sesi berbeda dihitung terpisah. Booking yang lebih awal dalam sesi ini membatasi jam mulai setelahnya.
                </p>
              </div>
            ) : (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center gap-2 text-xs text-emerald-800">
                <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  <strong>Sepeda Kosong Seharian Penuh</strong> pada {formatDateIndo(selectedDate)}. Anda bebas memilih jam kapan saja!
                </span>
              </div>
            )}

            {/* REAL-TIME AVAILABILITY NOTIFICATION */}
            {isAvailable ? (
              <div className="p-3.5 bg-emerald-50 border border-emerald-300 rounded-2xl flex items-center gap-3 text-xs text-emerald-900 shadow-xs">
                <div className="w-8 h-8 rounded-full bg-emerald-500 text-white flex items-center justify-center font-bold shrink-0">
                  <CheckCircle className="w-5 h-5" />
                </div>
                <div>
                  <strong className="text-emerald-800 block text-xs">
                    JAM INI KOSONG & BISA DIBOOKING!
                  </strong>
                  <span className="text-emerald-700">
                    Waktu mulai sewa <strong>{startTime} WIB</strong> pada tanggal {formatDateIndo(selectedDate)}.
                    {nextBooking && (
                      <> Sepeda harus kembali sebelum <strong>{nextBooking.startTime} WIB</strong>.</>
                    )}
                  </span>
                </div>
              </div>
            ) : (
              <div className="p-3.5 bg-rose-50 border-2 border-rose-400 rounded-2xl flex items-start gap-3 text-xs text-rose-900 shadow-xs">
                <div className="w-8 h-8 rounded-full bg-rose-600 text-white flex items-center justify-center font-bold shrink-0 mt-0.5 shadow-sm">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <strong className="text-rose-900 block text-sm font-black">
                    ⛔ TRANSAKSI DITOLAK / DILARANG DOUBLE BOOKING!
                  </strong>
                  <p className="text-rose-800 mt-1 font-semibold leading-relaxed">
                    {conflictReason || `Unit sepeda sudah dipesan sejak ${conflictingBooking?.startTime} WIB oleh ${conflictingBooking?.customerName || 'penyewa lain'}.`}
                  </p>
                  <span className="text-[11px] text-rose-600 block mt-1 font-medium">
                    ⚠️ Transaksi tidak bisa diproses jika unit sepeda masih memiliki booking aktif dan belum tercatat kembali.
                  </span>
                </div>
              </div>
            )}

            {/* Bagan Jam Harian - Seperti Kursi Bioskop */}
            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                <span className="font-extrabold text-slate-900 flex items-center gap-1.5">
                  <Timer className="w-4 h-4 text-emerald-600" />
                  Bagan Jadwal Jam (Pilih Jam Mulai Langsung di Bawah):
                </span>
                <span className="text-[11px] text-slate-500">
                {isAvailable ? '🟢 Tersedia untuk jam yang dipilih' : '🔴 Jam yang dipilih tidak tersedia'}
                </span>
              </div>

              {/* Grid Kursi/Jam (06:00 s/d 23:00) */}
              <div className="grid grid-cols-6 sm:grid-cols-9 md:grid-cols-9 lg:grid-cols-[repeat(18,minmax(0,1fr))] gap-1 sm:gap-1.5 text-center">
                {timelineHours.map(h => {
                  const hourStr = `${String(h).padStart(2, '0')}:00`;
                  const isHourPast = isPastHourToday(selectedDate, h);
                  const hourAvailability = checkCustomTimeCollision(
                    bike.id,
                    selectedDate,
                    hourStr,
                    hourStr,
                    bookings,
                    bike
                  );
                  const isHourAfterLastOrder = hourStr > MAX_BOOKING_START_TIME;
                  const isHourBooked = hourAvailability.isAvailable === false && !isHourPast && !isHourAfterLastOrder;
                  const isHourUnavailable = isHourPast || isHourAfterLastOrder || isHourBooked;
                  const isUserSelected = startTime === hourStr;

                  return (
                    <button
                      key={h}
                      type="button"
                      disabled={isHourUnavailable}
                      onClick={() => {
                        setStartTime(hourStr);
                        setSelectedTimeSession(getSessionForTime(hourStr));
                      }}
                      className={`p-1.5 rounded-xl flex flex-col items-center justify-center transition-all ${
                        isHourPast
                          ? 'bg-slate-200/90 text-slate-400 border border-slate-300 font-medium cursor-not-allowed opacity-60'
                          : isHourAfterLastOrder
                          ? 'bg-slate-100 text-slate-400 border border-slate-200 font-medium cursor-not-allowed'
                          : isHourBooked
                          ? 'bg-rose-500 text-white font-extrabold shadow-xs cursor-not-allowed'
                          : isUserSelected
                          ? 'bg-amber-400 text-slate-950 font-black ring-2 ring-amber-500 shadow-sm scale-105 cursor-pointer'
                          : 'bg-white hover:bg-emerald-50 text-slate-700 border border-slate-200 hover:border-emerald-400 font-semibold cursor-pointer'
                      }`}
                      title={
                        isHourPast
                          ? `Pukul ${hourStr} SUDAH LEWAT HARI INI`
                          : isHourAfterLastOrder
                          ? `Jam mulai booking paling akhir adalah ${MAX_BOOKING_START_TIME} WIB`
                          : isHourBooked
                          ? hourAvailability.conflictReason || `Pukul ${hourStr} tidak tersedia`
                          : isUserSelected
                          ? `Pukul ${hourStr} TERPILIH`
                          : `Klik untuk mulai sewa pukul ${hourStr}`
                      }
                    >
                      <span className="text-[11px] font-mono leading-none">{String(h).padStart(2, '0')}</span>
                      <span className="text-[8px] uppercase tracking-tighter mt-0.5 opacity-90">
                        {isHourPast ? 'Lewat' : isHourAfterLastOrder ? 'Tutup' : isHourBooked ? 'Terisi' : isUserSelected ? 'Pilih' : 'Free'}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Keterangan Warna / Legenda */}
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2 border-t border-slate-200/80 text-[10px] text-slate-600">
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-md bg-white border border-slate-300"></span>
                  <strong>Putih:</strong> Jam Kosong (Bebas Dipilih)
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-md bg-amber-400 border border-amber-500"></span>
                  <strong>Kuning:</strong> Jam Pilihan Anda
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-md bg-rose-500"></span>
                  <strong>Merah:</strong> Sudah Terisi / Di Jalan
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-md bg-slate-200 border border-slate-300"></span>
                  <strong>Abu:</strong> Sudah Lewat Hari Ini
                </span>
              </div>
            </div>
          </div>

          {/* ======================================================== */}
          {/* LANGKAH 4: DATA DIRI & KIRIM KE WHATSAPP                */}
          {/* ======================================================== */}
          {isCustomer && (
            <div className="space-y-3 pt-2 border-t border-slate-100">
              <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center text-[11px] font-bold">
                  4
                </span>
                Data Diri Anda:
              </span>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">
                    Nama Lengkap Anda *
                  </label>
                  <input
                    type="text"
                    placeholder="Contoh: Budi Santoso"
                    value={customerName}
                    onChange={e => setCustomerName(e.target.value)}
                    className="w-full text-base sm:text-xs px-3.5 py-2.5 sm:py-2 border border-slate-300 rounded-xl bg-white focus:outline-emerald-500 font-medium"
                    required
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-600 block mb-1">
                    Nomor WhatsApp Aktif Anda (Hanya Angka) *
                  </label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    required
                    placeholder="0812xxxxxxxx"
                    value={customerPhone}
                    onChange={e => {
                      const nextValue = e.target.value.replace(/\D/g, '');
                      if (e.target.value !== nextValue) {
                        alert('Nomor WhatsApp hanya boleh berisi angka. Huruf atau simbol tidak diperbolehkan.');
                      }
                      setCustomerPhone(nextValue);
                    }}
                    className="w-full text-base sm:text-xs px-3.5 py-2.5 sm:py-2 border border-slate-300 rounded-xl bg-white focus:outline-emerald-500 font-medium"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Sticky Bottom Footer Drawer */}
        <div className="bg-slate-900 text-white p-4 sm:p-5 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-400">Jadwal:</span>
              <span className="px-2 py-0.5 rounded bg-amber-400 text-slate-950 font-bold text-xs">
                {formatDateIndo(selectedDate)}, mulai {startTime} WIB
              </span>
            </div>

            {!isCustomer ? (
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-xl font-extrabold text-emerald-400">
                  {formatRupiah(rateInfo.ratePerHour)}/jam
                </span>
                <span className="text-[11px] text-slate-400">
                  (biaya dihitung proporsional saat pengembalian • {rateInfo.label})
                </span>
              </div>
            ) : (
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-sm font-extrabold text-emerald-400">
                  Unit Bebas Bentrok &amp; Siap Di-ACC
                </span>
                <span className="text-[11px] text-slate-400">
                  (biaya dihitung saat pengembalian)
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 text-xs text-slate-400 hover:text-white transition-colors"
            >
              Batal
            </button>

            {isCustomer ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!isAvailable}
                  onClick={handleSendToWhatsApp}
                  className={`px-4 py-2.5 rounded-xl font-bold text-xs transition-all flex items-center justify-center gap-1.5 shadow-md ${
                    isAvailable
                      ? 'bg-emerald-500 hover:bg-emerald-600 text-slate-950 cursor-pointer'
                      : 'bg-rose-950/70 text-rose-300 border border-rose-800/80 cursor-not-allowed opacity-80'
                  }`}
                  title={!isAvailable ? 'Jadwal bentrok atau unit masih di jalan' : 'Pesan'}
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>{isAvailable ? 'Pesan via WhatsApp' : '⛔ Jam Bentrok / Di Jalan'}</span>
                </button>

                <button
                  type="button"
                  disabled={!isAvailable}
                  onClick={() => {
                    if (onAdminInputDirect) {
                      onAdminInputDirect(bike, selectedDate, startTime, customerName, customerPhone);
                    }
                  }}
                  className={`px-3.5 py-2.5 rounded-xl font-bold text-xs transition-all flex items-center justify-center gap-1.5 shadow-md ${
                    isAvailable
                      ? 'bg-amber-400 hover:bg-amber-500 text-slate-950 cursor-pointer'
                      : 'bg-slate-800 text-slate-500 cursor-not-allowed opacity-70'
                  }`}
                  title="Lanjut isi form booking langsung ke sistem"
                >
                  <Plus className="w-4 h-4" />
                  <span>Isi Form Booking</span>
                </button>
              </div>
            ) : currentRole === 'karyawan' ? (
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold px-3 py-2 rounded-xl bg-slate-800 text-slate-300 border border-slate-700">
                  Mode Staf: Khusus Memantau Jadwal (Hanya Lihat)
                </span>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold transition-all cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={!isAvailable}
                onClick={() => {
                  if (onAdminInputDirect) {
                    onAdminInputDirect(bike, selectedDate, startTime, customerName, customerPhone);
                  }
                }}
                className={`px-5 py-2.5 rounded-xl font-bold text-xs transition-all flex items-center justify-center gap-2 shadow-md ${
                  isAvailable
                    ? 'bg-amber-500 hover:bg-amber-600 text-slate-950 cursor-pointer'
                    : 'bg-rose-950/70 text-rose-300 border border-rose-800/80 cursor-not-allowed opacity-80'
                }`}
                title={!isAvailable ? 'Double booking dilarang' : 'Input'}
              >
                <Plus className="w-4 h-4" />
                <span>{isAvailable ? 'Input Booking Jam Ini' : '⛔ Dilarang Double Transaksi'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
