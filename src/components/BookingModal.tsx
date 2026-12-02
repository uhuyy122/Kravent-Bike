import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  Calendar,
  Clock,
  CheckCircle,
  Bike as BikeIcon,
  Phone,
  MessageCircle,
  ShieldAlert,
  Send,
  Search,
  Check,
  ChevronRight,
  ChevronLeft,
  User,
  CreditCard,
  Layers,
  Sparkles,
  Info,
  DollarSign,
  PackagePlus,
  Plus,
  Minus,
  Luggage
} from 'lucide-react';
import { Bike, Booking, PaymentMethod, BookingAddonItem } from '../types';
import { formatRupiah, formatDateIndo, getCategoryLabel } from '../utils/formatters';
import { useApp } from '../context/AppContext';
import { getDateRateInfo } from '../utils/pricingUtils';
import {
  getTodayDateStr,
  checkBikeBookingConflict,
  getSessionForTime,
  getOperatingHoursForSession,
  isPastHourToday,
  BookingTimeSession,
  MAX_BOOKING_START_TIME,
  OPERATING_START_MINUTES
} from '../utils/scheduleUtils';
import { OFFICIAL_ADDONS } from '../data/addons';
import { ADMIN_WHATSAPP_NUMBER } from '../utils/whatsapp';
import { getBookingAddonTotal } from '../utils/bookingUtils';

interface BookingModalProps {
  bike?: Bike;
  initialSelectedBikeIds?: string[];
  initialDate?: string;
  initialStartTime?: string;
  initialCustomerName?: string;
  initialCustomerPhone?: string;
  initialStep?: 1 | 2 | 3 | 4;
  onClose: () => void;
  onBookingSuccess?: (bookings: Booking[]) => void;
}

// Opsi Cepat Fasilitas Penitipan Barang di Outlet Kravent Bike (Default Kosong)
const CUSTODY_PRESETS = [
  { id: 'motor', label: 'Titip Motor', icon: '🏍️' },
  { id: 'tas', label: 'Titip Tas / Ransel', icon: '🎒' },
  { id: 'helm', label: 'Titip Helm Pribadi', icon: '⛑️' },
  { id: 'jaket', label: 'Titip Jaket', icon: '🧥' },
  { id: 'kunci', label: 'Titip Kunci Kendaraan', icon: '🔑' },
  { id: 'sepatu', label: 'Titip Sepatu', icon: '👟' },
];

export const BookingModal: React.FC<BookingModalProps> = ({
  bike,
  initialSelectedBikeIds,
  initialDate,
  initialStartTime,
  initialCustomerName,
  initialCustomerPhone,
  initialStep = 1,
  onClose,
  onBookingSuccess,
}) => {
  const { addBooking, currentRole, bikes, bookings } = useApp();

  const isCustomer = currentRole === 'customer';
  const todayStr = getTodayDateStr();

  const getDefaultStartTime = (preferredTime?: string) => {
    if (preferredTime) {
      const [rawHour, rawMinute = '00'] = preferredTime.split(':');
      const hour = Math.min(Math.max(Number(rawHour), 6), 21);
      const minute = OPERATING_START_MINUTES.includes(rawMinute) ? rawMinute : '00';
      if (hour === 21) return '21:00';
      return `${String(hour).padStart(2, '0')}:${minute}`;
    }
    const curH = new Date().getHours();
    const nextH = Math.min(Math.max(curH + 1, 6), 21);
    return `${String(nextH).padStart(2, '0')}:00`;
  };

  // ALUR PROSES BISNIS RESMI OWNER:
  // LANGKAH 1: INPUT DULU DATA DIRI & FASILITAS PENITIPAN
  // LANGKAH 2: PILIH JAM (ORDER 06:00 - 21:00, TUTUP MAKSIMAL 23:00)
  // LANGKAH 3: PILIH SEPEDA YANG READY DI JAM TERSEBUT (BISA > 1 UNIT)
  // LANGKAH 4: TAMBAHAN YANG LAINNYA (ADDONS & ACC WHATSAPP)
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3 | 4>(initialStep);

  // LANGKAH 1: DATA DIRI & FASILITAS PENITIPAN
  const [customerName, setCustomerName] = useState(initialCustomerName || '');
  const [customerPhone, setCustomerPhone] = useState(initialCustomerPhone || '');
  // Catatan penitipan default KOSONG sesuai instruksi owner
  const [notes, setNotes] = useState('');

  // LANGKAH 2: WAKTU & JADWAL SEWA
  const [startDate, setStartDate] = useState(() => {
    return initialDate && initialDate >= todayStr ? initialDate : todayStr;
  });

  const [selectedTimeSession, setSelectedTimeSession] = useState<BookingTimeSession>(() => {
    const fallbackStartTime = getDefaultStartTime(initialStartTime);
    return getSessionForTime(fallbackStartTime);
  });

  const [startTime, setStartTime] = useState(() => getDefaultStartTime(initialStartTime));

  // LANGKAH 3: PILIH SEPEDA
  const [selectedBikeIds, setSelectedBikeIds] = useState<string[]>(() => {
    if (initialSelectedBikeIds && initialSelectedBikeIds.length > 0) {
      return initialSelectedBikeIds;
    }
    if (bike) {
      return [bike.id];
    }
    return [];
  });
  const [bikeSearchQuery, setBikeSearchQuery] = useState('');
  const [bikeCategoryFilter, setBikeCategoryFilter] = useState('all');

  // LANGKAH 4: TAMBAHAN & PEMBAYARAN
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('bayar_nanti');
  const [selectedAddons, setSelectedAddons] = useState<Record<string, Record<string, number>>>({});

  const addonStockUsageMap = useMemo<Record<string, number>>(() => {
    const usage: Record<string, number> = {};
    OFFICIAL_ADDONS.forEach(addon => {
      usage[addon.id] = 0;
    });

    bookings.forEach(booking => {
      if (!booking.addons?.length) return;
      if (booking.status === 'selesai' || booking.status === 'dibatalkan') return;

      booking.addons.forEach(addonItem => {
        if (!addonItem || addonItem.quantity <= 0) return;
        usage[addonItem.id] = (usage[addonItem.id] || 0) + addonItem.quantity;
      });
    });

    return usage;
  }, [bookings]);

  const getAddonAvailability = (addonId: string) => {
    const target = OFFICIAL_ADDONS.find(a => a.id === addonId);
    const usedByOtherOrders = addonStockUsageMap[addonId] || 0;
    const maxStock = target ? target.maxStock : 99;
    const availableStock = Math.max(0, maxStock - usedByOtherOrders);

    return {
      maxStock,
      usedByOtherOrders,
      availableStock,
    };
  };

  const handleUpdateAddonQty = (bikeId: string, addonId: string, delta: number) => {
    setSelectedAddons(prev => {
      const target = OFFICIAL_ADDONS.find(a => a.id === addonId);
      if (!target) return prev;

      const maxAvailable = Math.max(0, target.maxStock - (addonStockUsageMap[addonId] || 0));
      const totalQtyInCurrentOrder = selectedBikeIds.reduce(
        (sum, selectedBikeId) => sum + (prev[selectedBikeId]?.[addonId] || 0),
        0
      );

      if (delta > 0 && totalQtyInCurrentOrder + delta > maxAvailable) {
        return prev;
      }

      const currentBikeQty = prev[bikeId]?.[addonId] || 0;
      const next = Math.max(0, currentBikeQty + delta);
      return {
        ...prev,
        [bikeId]: { ...prev[bikeId], [addonId]: next },
      };
    });
  };

  const selectedAddonList: BookingAddonItem[] = useMemo(() => {
    return OFFICIAL_ADDONS.flatMap(addon => {
      const quantity = selectedBikeIds.reduce(
        (sum, bikeId) => sum + (selectedAddons[bikeId]?.[addon.id] || 0),
        0
      );
      return quantity > 0
        ? [{ id: addon.id, name: addon.name, price: addon.price, quantity }]
        : [];
    });
  }, [selectedAddons, selectedBikeIds]);

  const getBikeAddonList = (bikeId: string): BookingAddonItem[] =>
    OFFICIAL_ADDONS
      .filter(addon => (selectedAddons[bikeId]?.[addon.id] || 0) > 0)
      .map(addon => ({
        id: addon.id,
        name: addon.name,
        price: addon.price,
        quantity: selectedAddons[bikeId]?.[addon.id] || 0,
      }));

  const getBikeAddonTotal = (bikeId: string) =>
    getBikeAddonList(bikeId).reduce((sum, addon) => sum + addon.price * addon.quantity, 0);

  const validateSelectedAddonsStock = () => {
    const overLimit: string[] = [];

    OFFICIAL_ADDONS.forEach(addon => {
      const totalSelected = selectedBikeIds.reduce(
        (sum, bikeId) => sum + (selectedAddons[bikeId]?.[addon.id] || 0),
        0
      );
      const available = getAddonAvailability(addon.id).availableStock;

      if (totalSelected > available) {
        overLimit.push(`${addon.name} (${totalSelected}/${addon.maxStock} dipilih, sisa ${Math.max(0, available)} tersedia)`);
      }
    });

    return overLimit;
  };

  const grandTotalAddonCost = useMemo(() => {
    return selectedAddonList.reduce((sum, item) => sum + item.price * item.quantity, 0);
  }, [selectedAddonList]);

  // Success state for multiple bookings
  const [confirmedBookings, setConfirmedBookings] = useState<Booking[] | null>(null);
  const [groupBookingCode, setGroupBookingCode] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [lastWhatsAppUrl, setLastWhatsAppUrl] = useState<string>('');

  // Selected bike objects
  const selectedBikes = useMemo(() => {
    return bikes.filter(b => selectedBikeIds.includes(b.id));
  }, [bikes, selectedBikeIds]);

  const sessionHours = getOperatingHoursForSession(selectedTimeSession);

  // Auto-switch startTime ke jam aktif pertama jika jam terpilih sudah lewat untuk hari ini
  useEffect(() => {
    const sessionHours = getOperatingHoursForSession(selectedTimeSession);
    const currentSessionValid = selectedTimeSession === getSessionForTime(startTime);

    if (!currentSessionValid) {
      const fallbackHour = sessionHours.find(t => !isPastHourToday(startDate, t)) || sessionHours[0];
      setStartTime(fallbackHour);
      return;
    }

    if (startDate === todayStr && isPastHourToday(startDate, startTime)) {
      const firstValidHour = sessionHours.find(t => !isPastHourToday(startDate, t));
      if (firstValidHour) {
        setStartTime(firstValidHour);
      }
    }
  }, [startDate, startTime, selectedTimeSession, todayStr]);

  // Evaluasi ketersediaan sepeda untuk waktu mulai yang dipilih
  const bikeAvailabilityMap = useMemo(() => {
    const map = new Map<string, {
      isAvailable: boolean;
      message?: string;
      nextBooking?: Booking;
    }>();
    bikes.forEach(b => {
      const conflict = checkBikeBookingConflict(
        b.id,
        startDate,
        startTime,
        startTime,
        bookings,
        b,
        undefined,
        currentRole === 'admin'
      );
      map.set(b.id, {
        isAvailable: !conflict.hasConflict,
        message: conflict.message,
        nextBooking: conflict.nextBooking,
      });
    });
    return map;
  }, [bikes, startDate, startTime, bookings, currentRole]);

  // Cek bentrok khusus untuk unit sepeda yang telah dicentang
  const selectedBikeConflicts = useMemo(() => {
    return selectedBikes.map(b => {
      const info = bikeAvailabilityMap.get(b.id);
      return {
        bike: b,
        hasConflict: info ? !info.isAvailable : false,
        message: info?.message,
        nextBooking: info?.nextBooking,
      };
    });
  }, [selectedBikes, bikeAvailabilityMap]);

  const hasAnyConflict = selectedBikeConflicts.some(c => c.hasConflict);
  const conflictItems = selectedBikeConflicts.filter(c => c.hasConflict);

  // Tarif sewa dihitung saat unit dikembalikan berdasarkan durasi aktual.
  const rateInfo = getDateRateInfo(startDate);

  // Filter sepeda
  const filteredBikes = useMemo(() => {
    return bikes.filter(b => {
      const matchesSearch =
        b.name.toLowerCase().includes(bikeSearchQuery.toLowerCase()) ||
        b.brand.toLowerCase().includes(bikeSearchQuery.toLowerCase()) ||
        b.licenseNumber.toLowerCase().includes(bikeSearchQuery.toLowerCase());
      const matchesCategory =
        bikeCategoryFilter === 'all' || b.category === bikeCategoryFilter;
      return matchesSearch && matchesCategory;
    });
  }, [bikes, bikeSearchQuery, bikeCategoryFilter]);

  // Toggle bike selection
  const handleToggleBike = (bikeId: string) => {
    const avail = bikeAvailabilityMap.get(bikeId);
    if (avail && !avail.isAvailable) {
      alert(`Sepeda ini tidak dapat dipilih: ${avail.message || 'Bentrok jadwal dengan penyewa lain di jam tersebut.'}`);
      return;
    }

    setSelectedBikeIds(prev => {
      if (prev.includes(bikeId)) {
        return prev.filter(id => id !== bikeId);
      } else {
        return [...prev, bikeId];
      }
    });
  };

  const handleSelectAllAvailable = () => {
    const availableIds = bikes
      .filter(b => {
        const info = bikeAvailabilityMap.get(b.id);
        return info && info.isAvailable;
      })
      .map(b => b.id);
    setSelectedBikeIds(availableIds);
  };

  const handleClearSelection = () => {
    setSelectedBikeIds([]);
  };

  // Toggle Catatan Penitipan Barang
  const handleToggleCustodyPreset = (presetLabel: string) => {
    setNotes(prev => {
      const currentList = prev
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);

      const exists = currentList.some(item => item.toLowerCase() === presetLabel.toLowerCase());
      if (exists) {
        return currentList.filter(item => item.toLowerCase() !== presetLabel.toLowerCase()).join(', ');
      } else {
        return currentList.length > 0 ? `${prev.trim()}, ${presetLabel}` : presetLabel;
      }
    });
  };

  // Validasi Step 1: Input Data Diri ➔ Lanjut Pilih Jam
  const handleProceedToStep2 = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim()) {
      alert('Mohon isi nama lengkap / atas nama pemesan terlebih dahulu.');
      return;
    }
    if (!customerPhone.trim()) {
      alert('Mohon isi nomor WhatsApp aktif pemesan.');
      return;
    }
    setCurrentStep(2);
  };

  // Validasi Step 2: Pilih Jam ➔ Lanjut Pilih Sepeda
  const handleProceedToStep3 = (e: React.FormEvent) => {
    e.preventDefault();

    if (startTime < '06:00' || startTime > MAX_BOOKING_START_TIME) {
      alert(`Jam order sewa adalah mulai pukul 06:00 hingga ${MAX_BOOKING_START_TIME} WIB.`);
      return;
    }

    setCurrentStep(3);
  };

  // Validasi Step 3: Pilih Sepeda ➔ Lanjut Tambahan & Konfirmasi
  const handleProceedToStep4 = () => {
    if (!customerPhone.trim()) {
      alert('Mohon isi nomor WhatsApp aktif pemesan sebelum melanjutkan.');
      setCurrentStep(1);
      return;
    }

    if (selectedBikeIds.length === 0) {
      alert('Silakan pilih minimal 1 sepeda yang ready di jam tersebut.');
      return;
    }
    if (hasAnyConflict) {
      const conflictMsg = conflictItems
        .map(c => `• [${c.bike.licenseNumber}] ${c.bike.name}: ${c.message}`)
        .join('\n');
      alert(`Ada sepeda yang bentrok dengan penyewa lain di jam tersebut:\n${conflictMsg}\n\nSilakan hapus pilihan sepeda yang bentrok.`);
      return;
    }

    const overLimit = validateSelectedAddonsStock();
    if (overLimit.length > 0) {
      alert(`Stok perlengkapan tidak cukup untuk pilihan saat ini:\n• ${overLimit.join('\n• ')}\n\nSilakan kurangi jumlah atau pilih item yang masih tersedia.`);
      return;
    }

    setCurrentStep(4);
  };

  // Submit Admin/Staff Langsung
  const handleSubmitAdminMultiBooking = async (e: React.FormEvent) => {
    e.preventDefault();

    if (selectedBikes.length === 0) {
      alert('Pilih minimal 1 sepeda yang akan disewa.');
      return;
    }

    const overLimit = validateSelectedAddonsStock();
    if (overLimit.length > 0) {
      alert(`Stok perlengkapan tidak cukup untuk transaksi ini:\n• ${overLimit.join('\n• ')}\n\nSilakan sesuaikan jumlah perlengkapan.`);
      return;
    }

    if (hasAnyConflict) {
      const conflictMsg = conflictItems
        .map(c => `• [${c.bike.licenseNumber}] ${c.bike.name}: ${c.message}`)
        .join('\n');
      alert(`TRANSAKSI DITOLAK KARENA BENTROK JADWAL:\n${conflictMsg}`);
      return;
    }

    setIsSubmitting(true);

    try {
      const randomSuffix = Math.floor(100 + Math.random() * 900);
      const datePart = startDate.replace(/-/g, '').slice(4);
      const generatedGroupCode = `GRP-${datePart}-${randomSuffix}`;
      setGroupBookingCode(generatedGroupCode);

      const createdList: Booking[] = [];
      const isPayLater = paymentMethod === 'bayar_nanti';

      for (let i = 0; i < selectedBikes.length; i++) {
        const selectedBike = selectedBikes[i];
        const bikeAddons = getBikeAddonList(selectedBike.id);
        const newBooking = await addBooking({
          bikeId: selectedBike.id,
          bikeName: selectedBike.name,
          bikeImage: selectedBike.imageUrl,
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          startDate,
          startTime,
          endDate: startDate,
          endTime: '',
          bookingSession: getSessionForTime(startTime) === 'pagi' ? 'pagi' : 'siang',
          totalPrice: 0,
          depositAmount: selectedBike.depositRequired || 0,
          status: 'booking',
          paymentMethod,
          paymentStatus: isPayLater ? 'belum_lunas' : 'lunas',
          notes: notes.trim()
            ? `${notes.trim()} (Rombongan ${i + 1}/${selectedBikes.length} - ${generatedGroupCode})`
            : `Rombongan ${i + 1}/${selectedBikes.length} - ${generatedGroupCode}`,
          handoverBy: currentRole === 'admin' ? 'Admin Pemilik' : 'Staff Toko Kasir',
          groupBookingCode: generatedGroupCode,
          groupItemIndex: i + 1,
          groupItemTotal: selectedBikes.length,
          addons: bikeAddons,
          addonTotalCost: getBikeAddonTotal(selectedBike.id),
          approvedAt: new Date().toISOString(),
          approvedBy: currentRole === 'admin' ? 'Admin Pemilik' : 'Staff Toko Kasir',
        });
        createdList.push(newBooking);
      }

      setConfirmedBookings(createdList);
      if (onBookingSuccess) {
        onBookingSuccess(createdList);
      }
    } catch (err) {
      console.error('Gagal menyimpan booking rombongan:', err);
      alert('Gagal mencatat booking: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Submit Customer ➔ Simpan Pending ke TiDB + Buka WhatsApp Admin
  const handleCustomerSendWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();

    if (selectedBikes.length === 0) {
      alert('Silakan pilih minimal 1 sepeda terlebih dahulu.');
      return;
    }

    const overLimit = validateSelectedAddonsStock();
    if (overLimit.length > 0) {
      alert(`Stok perlengkapan tidak cukup untuk pesanan ini:\n• ${overLimit.join('\n• ')}\n\nSilakan sesuaikan jumlah perlengkapan.`);
      return;
    }

    if (hasAnyConflict) {
      const conflictMsg = conflictItems
        .map(c => `• [${c.bike.licenseNumber}] ${c.bike.name}: ${c.message}`)
        .join('\n');
      alert(`Pemesanan tidak dapat dikirim karena ada sepeda yang bentrok:\n${conflictMsg}`);
      return;
    }

    setIsSubmitting(true);
    const whatsappWindow = window.open('about:blank', '_blank');
    let whatsappOpened = false;

    try {
      const randomSuffix = Math.floor(100 + Math.random() * 900);
      const datePart = startDate.replace(/-/g, '').slice(4);
      const generatedGroupCode = `GRP-${datePart}-${randomSuffix}`;
      setGroupBookingCode(generatedGroupCode);

      const createdList: Booking[] = [];

      for (let i = 0; i < selectedBikes.length; i++) {
        const selectedBike = selectedBikes[i];
        const bikeAddons = getBikeAddonList(selectedBike.id);
        const newBooking = await addBooking({
          bikeId: selectedBike.id,
          bikeName: selectedBike.name,
          bikeImage: selectedBike.imageUrl,
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim() || '-',
          startDate,
          startTime,
          endDate: startDate,
          endTime: '',
          bookingSession: getSessionForTime(startTime) === 'pagi' ? 'pagi' : 'siang',
          totalPrice: 0,
          depositAmount: selectedBike.depositRequired || 0,
          status: 'pending', // Menunggu ACC Admin
          paymentMethod: 'bayar_nanti',
          paymentStatus: 'belum_lunas',
          notes: notes.trim()
            ? `${notes.trim()} (Rombongan ${i + 1}/${selectedBikes.length} - ${generatedGroupCode})`
            : `Rombongan ${i + 1}/${selectedBikes.length} - ${generatedGroupCode}`,
          handoverBy: 'Menunggu ACC Admin',
          groupBookingCode: generatedGroupCode,
          groupItemIndex: i + 1,
          groupItemTotal: selectedBikes.length,
          addons: bikeAddons,
          addonTotalCost: getBikeAddonTotal(selectedBike.id),
        });
        createdList.push(newBooking);
      }

      setConfirmedBookings(createdList);

      const bikeListText = selectedBikes
        .map((b, idx) => `  ${idx + 1}. ${b.name} (Kode: ${b.licenseNumber})`)
        .join('\n');

      const addonListText = selectedAddonList.length > 0
        ? [
            ...selectedBikes.flatMap(selectedBike => {
              const bikeAddons = getBikeAddonList(selectedBike.id);
              return bikeAddons.length > 0
                ? [
                    `  ${selectedBike.name}:`,
                    ...bikeAddons.map(addon =>
                      `    • ${addon.name} (${addon.quantity} x ${formatRupiah(addon.price)}) = ${formatRupiah(addon.price * addon.quantity)}`
                    ),
                  ]
                : [];
            }),
            `  Total tambahan: ${formatRupiah(grandTotalAddonCost)}`,
          ].join('\n')
        : '  • Tidak ada perlengkapan tambahan';

      const textLines = [
        `Halo Admin Kravent Bike! Ada pesanan sewa baru dari website:`,
        `* Atas Nama: ${customerName}`,
        customerPhone ? `* No WhatsApp: ${customerPhone}` : '',
        `* Jadwal Sewa: ${formatDateIndo(startDate)}`,
        `* Jam Sewa: ${startTime} WIB (durasi dihitung saat pengembalian unit)`,
        `* Unit Sepeda (${selectedBikes.length} Unit):`,
        bikeListText,
        `* Tambahan Lainnya (Addons):`,
        addonListText,
        `* Pembayaran: Bayar di Akhir (Saat Pengembalian Unit)`,
        `Status: Pesanan telah tersimpan di website Kravent Bike dan menunggu tombol ACC Pesanan dari Admin.`,
        `Mohon konfirmasi ACC ketersediaan unit ini. Terima kasih!`
      ].filter(Boolean).join('\n');

      const whatsappUrl = `https://wa.me/${ADMIN_WHATSAPP_NUMBER}?text=${encodeURIComponent(textLines)}`;
      setLastWhatsAppUrl(whatsappUrl);
      if (whatsappWindow && !whatsappWindow.closed) {
        whatsappWindow.location.href = whatsappUrl;
        whatsappOpened = true;
      }

      if (onBookingSuccess) {
        onBookingSuccess(createdList);
      }
    } catch (err) {
      if (whatsappWindow && !whatsappOpened && !whatsappWindow.closed) {
        whatsappWindow.close();
      }
      console.error('Gagal memproses pesanan customer:', err);
      alert('Gagal memproses pesanan: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/80 backdrop-blur-xs flex min-h-full items-start sm:items-center justify-center p-2 sm:p-4 overscroll-contain">
      <div className="relative w-full max-w-3xl bg-white rounded-2xl sm:rounded-3xl shadow-2xl overflow-hidden my-2 sm:my-6 border border-slate-200 flex flex-col max-h-[94vh]">
        
        {/* MODAL HEADER WITH 4-STEP PROGRESS */}
        <div className="bg-slate-900 text-white px-5 py-4 shrink-0 border-b border-slate-800">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2.5">
              <div className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold shadow-xs ${
                isCustomer ? 'bg-emerald-500 text-slate-950' : 'bg-amber-500 text-slate-950'
              }`}>
                {isCustomer ? <MessageCircle className="w-4 h-4" /> : <BikeIcon className="w-4 h-4" />}
              </div>
              <div>
                <h3 className="font-extrabold text-sm sm:text-base tracking-tight">
                  {confirmedBookings
                    ? isCustomer
                      ? `Pesanan Berhasil Dikirim (${confirmedBookings.length} Sepeda)`
                      : `Booking Berhasil Diinput (${confirmedBookings.length} Sepeda)`
                    : isCustomer
                    ? 'Form Pemesanan Sepeda Kravent Bike'
                    : 'Input Booking Sepeda Kravent Bike'}
                </h3>
                <p className="text-[11px] text-slate-400">
                  Alur: (1) Data Diri ➔ (2) Pilih Jam ➔ (3) Pilih Sepeda ➔ (4) Tambahan &amp; ACC
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              title="Tutup Modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* 4 STEP WIZARD INDICATOR */}
          {!confirmedBookings && (
            <div className="grid grid-cols-4 gap-1 sm:gap-2 pt-2 border-t border-slate-800 text-xs">
              <button
                type="button"
                onClick={() => setCurrentStep(1)}
                className={`flex items-center justify-center gap-1 py-1.5 px-1.5 rounded-xl text-[10px] sm:text-xs font-bold transition-all cursor-pointer ${
                  currentStep === 1
                    ? 'bg-amber-400 text-slate-950 shadow-md font-extrabold'
                    : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800'
                }`}
              >
                <User className="w-3 h-3 shrink-0" />
                <span className="truncate">1. Data Diri</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (!customerName.trim() || !customerPhone.trim()) {
                    alert('Mohon isi nama dan no. WhatsApp pada Langkah 1 terlebih dahulu.');
                    return;
                  }
                  setCurrentStep(2);
                }}
                className={`flex items-center justify-center gap-1 py-1.5 px-1.5 rounded-xl text-[10px] sm:text-xs font-bold transition-all cursor-pointer ${
                  currentStep === 2
                    ? 'bg-amber-400 text-slate-950 shadow-md font-extrabold'
                    : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Clock className="w-3 h-3 shrink-0" />
                <span className="truncate">2. Pilih Jam</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (!customerName.trim() || !customerPhone.trim()) {
                    alert('Mohon isi data diri terlebih dahulu.');
                    setCurrentStep(1);
                    return;
                  }
                  setCurrentStep(3);
                }}
                className={`flex items-center justify-center gap-1 py-1.5 px-1.5 rounded-xl text-[10px] sm:text-xs font-bold transition-all cursor-pointer ${
                  currentStep === 3
                    ? 'bg-amber-400 text-slate-950 shadow-md font-extrabold'
                    : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800'
                }`}
              >
                <BikeIcon className="w-3 h-3 shrink-0" />
                <span className="truncate">3. Sepeda ({selectedBikeIds.length})</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (selectedBikeIds.length === 0) {
                    alert('Pilih minimal 1 sepeda pada Langkah 3 terlebih dahulu.');
                    setCurrentStep(3);
                    return;
                  }
                  if (!customerPhone.trim()) {
                    alert('Mohon isi nomor WhatsApp aktif pemesan sebelum melanjutkan.');
                    setCurrentStep(1);
                    return;
                  }
                  setCurrentStep(4);
                }}
                className={`flex items-center justify-center gap-1 py-1.5 px-1.5 rounded-xl text-[10px] sm:text-xs font-bold transition-all cursor-pointer ${
                  currentStep === 4
                    ? 'bg-amber-400 text-slate-950 shadow-md font-extrabold'
                    : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800'
                }`}
              >
                <PackagePlus className="w-3 h-3 shrink-0" />
                <span className="truncate">4. Tambahan</span>
              </button>
            </div>
          )}
        </div>

        {/* MODAL BODY */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {/* ========================================================= */}
          {/* STATE: CONFIRMED BOOKING SUCCESS SCREEN                   */}
          {/* ========================================================= */}
          {confirmedBookings ? (
            <div className="space-y-6">
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 text-center">
                <div className="w-14 h-14 bg-emerald-500 text-white rounded-full flex items-center justify-center mx-auto mb-2 shadow-md">
                  <CheckCircle className="w-7 h-7" />
                </div>
                <h4 className="font-extrabold text-slate-900 text-lg">
                  {isCustomer
                    ? `Pesanan Berhasil Disimpan & Menunggu ACC Admin!`
                    : `Booking Berhasil Diinput untuk ${confirmedBookings.length} Unit Sepeda!`}
                </h4>
                <p className="text-xs text-slate-600 mt-1 max-w-md mx-auto">
                  {isCustomer
                    ? `Data pesanan Anda telah masuk ke sistem Kravent Bike atas nama ${customerName}. Admin hanya perlu klik ACC dan sepeda langsung siap Anda ambil.`
                    : `Data telah tersimpan di sistem. Status unit sepeda otomatis diperbarui menjadi sedang disewa.`}
                </p>
                <div className="mt-3 inline-flex items-center gap-2 px-3 py-1 bg-white border border-emerald-300 rounded-xl text-xs font-bold text-emerald-800">
                  <span>Kode Booking: {groupBookingCode}</span>
                </div>
              </div>

              <div className="space-y-2">
                <span className="text-xs font-bold text-slate-700 block uppercase tracking-wider">
                  Rincian per Unit ({confirmedBookings.length} Unit):
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {confirmedBookings.map((b, idx) => (
                    <div key={b.id} className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-start gap-3">
                      <img src={b.bikeImage} alt={b.bikeName} className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0" />
                      <div className="min-w-0 flex-1 text-xs space-y-0.5">
                        <span className="font-mono text-[10px] bg-slate-200 px-1.5 py-0.5 rounded text-slate-700 font-bold">
                          Unit #{idx + 1}: {b.bookingCode}
                        </span>
                        <h5 className="font-bold text-slate-900 truncate mt-0.5">{b.bikeName}</h5>
                        <p className="text-[11px] text-slate-500">Mulai {b.startTime} WIB • durasi hingga pengembalian</p>
                        {b.addons?.length ? (
                          <div className="mt-1 border-t border-slate-200 pt-1.5">
                            {b.addons.map(addon => (
                              <div key={addon.id} className="flex justify-between gap-2 text-[10px] text-amber-800">
                                <span>{addon.name} x{addon.quantity}</span>
                                <span>{formatRupiah(addon.price * addon.quantity)}</span>
                              </div>
                            ))}
                            <div className="flex justify-between gap-2 border-t border-slate-200 mt-1 pt-1 text-[10px] font-bold text-amber-900">
                              <span>Total tambahan unit</span>
                              <span>{formatRupiah(getBookingAddonTotal(b))}</span>
                            </div>
                          </div>
                        ) : (
                          <p className="mt-1 text-[10px] text-slate-400">Tanpa biaya tambahan</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Catatan Titip Barang */}
              {notes.trim() && (
                <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-2xl text-xs space-y-1">
                  <span className="font-bold text-blue-950 block text-[11px] uppercase flex items-center gap-1.5">
                    <Luggage className="w-3.5 h-3.5 text-blue-600" />
                    Fasilitas / Catatan Barang Titipan di Outlet:
                  </span>
                  <p className="text-blue-900 font-medium text-[12px]">{notes.trim()}</p>
                </div>
              )}

              {/* Ringkasan Akhir */}
              <div className="border border-slate-200 rounded-2xl p-4 bg-slate-900 text-white space-y-2 text-xs">
                <div className="flex justify-between items-center text-slate-400">
                  <span>Atas Nama:</span>
                  <span className="font-bold text-white">{customerName} ({customerPhone})</span>
                </div>
                <div className="flex justify-between items-center text-slate-400">
                  <span>Jadwal Sewa:</span>
                  <span className="font-bold text-white">
                    {formatDateIndo(startDate)} mulai pukul {startTime} WIB
                  </span>
                </div>
                <div className="flex justify-between items-center text-slate-400">
                  <span>Status Pembayaran:</span>
                  <span className="font-bold text-amber-300">
                    Bayar di Akhir (Saat Pengembalian Sepeda)
                  </span>
                </div>
                <div className="pt-2 border-t border-slate-800 space-y-1">
                  <div className="flex justify-between items-center text-[11px]">
                    <span className="text-slate-300">Total perlengkapan tambahan:</span>
                    <span className="font-extrabold text-emerald-300">{formatRupiah(grandTotalAddonCost)}</span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    Biaya sewa sepeda dihitung saat pengembalian; perlengkapan ditambahkan ke total transaksi.
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
                {lastWhatsAppUrl && (
                  <div className="w-full sm:w-auto">
                    <a
                      href={lastWhatsAppUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="w-full sm:w-auto px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition-all shadow-md flex items-center justify-center gap-2"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>Buka WhatsApp Admin</span>
                    </a>
                    <p className="mt-1 text-[10px] text-slate-500">
                      Jika WhatsApp tidak terbuka otomatis, klik tombol ini lalu tekan Kirim.
                    </p>
                  </div>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full sm:w-auto px-6 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl transition-all shadow-md cursor-pointer ml-auto"
                >
                  Selesai &amp; Tutup
                </button>
              </div>
            </div>
          ) : currentStep === 1 ? (
            /* ========================================================= */
            /* LANGKAH 1: INPUT DULU DATA DIRI & FASILITAS PENITIPAN     */
            /* ========================================================= */
            <form onSubmit={handleProceedToStep2} className="space-y-4">
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3">
                <User className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-900 leading-relaxed">
                  <strong>Langkah 1 dari 4: Input Data Diri Pemesan</strong>
                  <p className="text-amber-800 mt-0.5">
                    Silakan masukkan nama dan nomor WhatsApp Anda terlebih dahulu. Anda juga dapat memilih fasilitas penitipan kendaraan atau barang di outlet Kravent Bike.
                  </p>
                </div>
              </div>

              <div className="space-y-3.5">
                <div>
                  <label className="text-xs font-bold text-slate-800 block mb-1">
                    Atas Nama / Nama Lengkap Pemesan *
                  </label>
                  <input
                    type="text"
                    required
                    autoFocus
                    placeholder="Contoh: Bpk. Taat / Rombongan Gowes Salatiga"
                    value={customerName}
                    onChange={e => setCustomerName(e.target.value)}
                    className="w-full text-base sm:text-sm px-3.5 py-2.5 sm:py-2 border border-slate-300 rounded-xl bg-white focus:outline-emerald-500 font-medium"
                  />
                  <span className="text-[11px] text-slate-400 mt-1 block">
                    Nama yang akan tercantum pada tiket sewa dan penagihan saat pengembalian sepeda.
                  </span>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-800 block mb-1">
                    Nomor WhatsApp / HP Aktif (Hanya Angka) *
                  </label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    required
                    placeholder="Contoh: 08123456789"
                    value={customerPhone}
                    onChange={e => {
                      const nextValue = e.target.value.replace(/\D/g, '');
                      if (e.target.value !== nextValue) {
                        alert('Nomor WhatsApp hanya boleh berisi angka. Huruf atau simbol tidak diperbolehkan.');
                      }
                      setCustomerPhone(nextValue);
                    }}
                    className="w-full text-base sm:text-sm px-3.5 py-2.5 sm:py-2 border border-slate-300 rounded-xl bg-white focus:outline-emerald-500 font-mono font-medium"
                  />
                  <span className="text-[11px] text-slate-400 mt-1 block">
                    Pastikan nomor yang diisi sesuai dengan nomor WhatsApp aktif pelanggan. Hanya angka yang diizinkan, dan nomor yang salah akan menghambat konfirmasi booking.
                  </span>
                </div>

                {/* FASILITAS PENITIPAN BARANG DI OUTLET & CATATAN */}
                <div className="bg-blue-50/60 border border-blue-200 rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Luggage className="w-4 h-4 text-blue-700" />
                      <span className="text-xs font-extrabold uppercase tracking-wider text-blue-950">
                        Fasilitas Penitipan Barang di Outlet (Opsional)
                      </span>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800">
                      Aman di Kasir Kravent
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Customer dapat menitipkan kendaraan (motor/mobil), tas/ransel, helm, jaket, atau kunci di outlet secara gratis selama bersepeda:
                  </p>

                  {/* Quick Toggle Chips */}
                  <div className="flex flex-wrap gap-1.5">
                    {CUSTODY_PRESETS.map(preset => {
                      const isChecked = notes.toLowerCase().includes(preset.label.toLowerCase());
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handleToggleCustodyPreset(preset.label)}
                          className={`text-xs px-2.5 py-1.5 rounded-xl border flex items-center gap-1.5 font-medium transition-all cursor-pointer ${
                            isChecked
                              ? 'bg-blue-600 text-white border-blue-600 shadow-xs font-bold'
                              : 'bg-white text-slate-700 border-slate-300 hover:border-blue-300 hover:bg-blue-50/50'
                          }`}
                        >
                          <span>{preset.icon}</span>
                          <span>{preset.label}</span>
                          {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                        </button>
                      );
                    })}
                  </div>

                  {/* Textarea untuk catatan bebas (default kosong) */}
                  <div>
                    <textarea
                      rows={2}
                      placeholder="Catatan barang titipan atau permintaan khusus (default kosong)..."
                      value={notes}
                      onChange={e => setNotes(e.target.value)}
                      className="w-full text-base sm:text-xs p-3 border border-slate-300 rounded-xl bg-white focus:outline-emerald-500 font-medium"
                    />
                    <span className="text-[10px] text-slate-400 mt-0.5 block">
                      Contoh: Titip motor Vario plat H 1234 XX, titip tas ransel hitam &amp; jaket.
                    </span>
                  </div>
                </div>
              </div>

              {/* FOOTER STEP 1 */}
              <div className="pt-4 border-t border-slate-200 flex items-center justify-between">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 text-xs text-slate-500 hover:text-slate-800 font-bold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-extrabold flex items-center gap-2 shadow-md transition-all cursor-pointer"
                >
                  <span>Lanjut: Pilih Jam Sewa</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </form>
          ) : currentStep === 2 ? (
            /* ========================================================= */
            /* LANGKAH 2: PILIH JAM (ORDER 06:00 - 21:00, TUTUP 23:00)   */
            /* ========================================================= */
            <form onSubmit={handleProceedToStep3} className="space-y-4">
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex items-start gap-3">
                <Clock className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                <div className="text-xs text-emerald-950 leading-relaxed">
                  <strong>Langkah 2 dari 4: Tentukan Jadwal &amp; Jam Sewa</strong>
                  <p className="text-emerald-800 mt-0.5">
                    Atas Nama: <strong className="text-emerald-950">{customerName}</strong> ({customerPhone}).
                    Jam mulai sewa dapat dipilih dari pukul <strong>06:00 s/d 21:00 WIB</strong>. Durasi dan biaya dihitung saat sepeda dikembalikan.
                  </p>
                </div>
              </div>

              {/* Tanggal Sewa */}
              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-800 block flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-emerald-600" />
                  Pilih Tanggal Sewa Sepeda:
                </label>
                <input
                  type="date"
                  min={todayStr}
                  value={startDate}
                  onChange={e => {
                    const val = e.target.value;
                    if (val && val < todayStr) {
                      alert('Tanggal kemarin tidak dapat dipilih.');
                      setStartDate(todayStr);
                      return;
                    }
                    setStartDate(val);
                  }}
                  className="w-full text-base sm:text-sm px-3.5 py-2.5 sm:py-2 border border-slate-300 rounded-xl bg-white focus:outline-emerald-500 font-bold"
                />
              </div>

              {/* Pagi vs Sore */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-800 flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-emerald-600" />
                    Pilih Sesi Jam Sewa:
                  </span>
                  <span className="font-extrabold text-emerald-700 font-mono">
                    Mulai: {startTime} WIB
                  </span>
                </div>

                <div className="flex items-center bg-slate-100 p-1 rounded-xl text-xs gap-1">
                  {(['pagi', 'sore'] as BookingTimeSession[]).map(session => {
                    const isActive = selectedTimeSession === session;
                    const label = session === 'pagi' ? 'Pagi (06:00 - 12:00)' : 'Sore (13:00 - 21:00)';

                    return (
                      <button
                        key={session}
                        type="button"
                        onClick={() => {
                          const nextSession = session;
                          const nextHours = getOperatingHoursForSession(nextSession);
                          const nextValidHour = nextHours.find(t => !isPastHourToday(startDate, t)) || nextHours[0];
                          setSelectedTimeSession(nextSession);
                          setStartTime(nextValidHour);
                        }}
                        className={`flex-1 px-3 py-2 rounded-lg font-bold transition-all ${
                          isActive
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-1.5 scrollbar-none text-xs">
                  {sessionHours.map(t => {
                    const isPast = isPastHourToday(startDate, t);
                    return (
                      <button
                        key={t}
                        type="button"
                        disabled={isPast}
                        onClick={() => {
                          setSelectedTimeSession(getSessionForTime(t));
                          setStartTime(t);
                        }}
                        title={isPast ? 'Jam ini sudah lewat untuk hari ini' : `Pilih jam mulai ${t} WIB`}
                        className={`px-3 py-1.5 rounded-xl border text-xs font-bold font-mono transition-all shrink-0 ${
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
                <div className="flex items-center gap-2 pt-0.5">
                  <span className="text-[10px] font-bold text-slate-500 shrink-0">Pilih menit:</span>
                  <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none">
                    {OPERATING_START_MINUTES.map(minute => {
                      const hour = startTime.slice(0, 2);
                      const minuteTime = `${hour}:${minute}`;
                      const isPast = isPastHourToday(startDate, minuteTime);
                      const isAfterMax = minuteTime > MAX_BOOKING_START_TIME;
                      const isSelected = startTime === minuteTime;
                      const isDisabled = isPast || isAfterMax;

                      return (
                        <button
                          key={minute}
                          type="button"
                          disabled={isDisabled}
                          onClick={() => setStartTime(minuteTime)}
                          title={isDisabled ? `Waktu ${minuteTime} tidak tersedia` : `Pilih ${minuteTime} WIB`}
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
                {startDate === todayStr && (
                  <p className="text-[10px] text-slate-500 italic">
                    * Jam yang telah lewat pada hari ini otomatis dinonaktifkan (coret).
                  </p>
                )}
              </div>

              {/* Schedule Summary Box */}
              <div className="p-3.5 rounded-2xl bg-slate-900 text-white text-xs flex items-center justify-between">
                <div>
                  <span className="text-slate-400 block text-[10px] uppercase font-bold tracking-wider">
                    Jadwal Gowes Terpilih:
                  </span>
                  <p className="font-extrabold text-sm text-emerald-400 mt-0.5">
                    {formatDateIndo(startDate)} • Mulai {startTime} WIB
                  </p>
                </div>
                <div className="text-right">
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 font-bold text-[11px] border border-emerald-500/30">
                    Order 06:00 - 21:00 • Tutup 23:00
                  </span>
                </div>
              </div>

              {/* FOOTER STEP 2 */}
              <div className="pt-4 border-t border-slate-200 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setCurrentStep(1)}
                  className="px-4 py-2.5 text-xs text-slate-600 hover:text-slate-900 font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Kembali (Data Diri)</span>
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-extrabold flex items-center gap-2 shadow-md transition-all cursor-pointer"
                >
                  <span>Lanjut: Pilih Sepeda Ready di Jam Ini</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </form>
          ) : currentStep === 3 ? (
            /* ========================================================= */
            /* LANGKAH 3: PILIH SEPEDA YANG READY DI JAM TERSEBUT         */
            /* ========================================================= */
            <div className="space-y-4">
              {/* Selected Window Banner */}
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <BikeIcon className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                  <div className="text-xs text-emerald-950 leading-relaxed">
                    <strong>Langkah 3 dari 4: Pilih Sepeda yang Siap Gowes</strong>
                    <p className="text-emerald-800 mt-0.5">
                      Mulai: <strong>{formatDateIndo(startDate)} pukul {startTime} WIB</strong>. Durasi dan biaya dihitung saat sepeda dikembalikan.
                      Centang sepeda yang ingin Anda sewa (Bisa pilih <strong>lebih dari 1 sepeda</strong> untuk rombongan!).
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setCurrentStep(2)}
                  className="px-2.5 py-1 text-[11px] bg-emerald-100 hover:bg-emerald-200 text-emerald-900 rounded-lg font-bold shrink-0 cursor-pointer"
                >
                  Ganti Jam
                </button>
              </div>

              {/* Search & Category Filter */}
              <div className="flex flex-col sm:flex-row items-center gap-2.5">
                <div className="relative w-full flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="Cari nama sepeda, tipe, kode unit (KB-01)..."
                    value={bikeSearchQuery}
                    onChange={e => setBikeSearchQuery(e.target.value)}
                    className="w-full text-xs pl-9 pr-3 py-2 border border-slate-300 rounded-xl bg-white focus:outline-emerald-500 font-medium"
                  />
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto w-full sm:w-auto pb-1 sm:pb-0 scrollbar-none text-xs">
                  {[
                    { id: 'all', label: 'Semua' },
                    { id: 'commuter', label: 'Commuter Bike' },
                    { id: 'mtb', label: 'MTB' },
                  ].map(cat => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setBikeCategoryFilter(cat.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                        bikeCategoryFilter === cat.id
                          ? 'bg-slate-900 text-white font-bold'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Selection Controls */}
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Klik kartu sepeda untuk memilih:</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSelectAllAvailable}
                    className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer"
                  >
                    + Pilih Semua yang Ready
                  </button>
                  <span>•</span>
                  <button
                    type="button"
                    onClick={handleClearSelection}
                    className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                  >
                    Kosongkan
                  </button>
                </div>
              </div>

              {/* Grid of Bikes to Select */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-[46vh] overflow-y-auto pr-1">
                {filteredBikes.map(b => {
                  const isSelected = selectedBikeIds.includes(b.id);
                  const avail = bikeAvailabilityMap.get(b.id);
                  const isAvailable = avail ? avail.isAvailable : true;
                  const isMaintenance = b.status === 'maintenance';

                  return (
                    <div
                      key={b.id}
                      onClick={() => {
                        if (isMaintenance) {
                          alert(`Sepeda [${b.licenseNumber}] sedang perbaikan/maintenance.`);
                          return;
                        }
                        if (!isAvailable) {
                          alert(`Sepeda [${b.licenseNumber}] sudah dipesan atau sedang disewa pada tanggal tersebut.`);
                          return;
                        }
                        handleToggleBike(b.id);
                      }}
                      className={`relative p-3 rounded-2xl border-2 transition-all cursor-pointer flex gap-3 text-xs ${
                        isSelected
                          ? 'border-emerald-500 bg-emerald-50/50 shadow-sm'
                          : isAvailable && !isMaintenance
                          ? 'border-slate-200 bg-white hover:border-emerald-300 hover:bg-slate-50'
                          : 'border-slate-200 bg-slate-100/80 opacity-60 cursor-not-allowed'
                      }`}
                    >
                      {/* Checkbox indicator */}
                      <div className="absolute top-3 right-3">
                        <div
                          className={`w-6 h-6 rounded-lg flex items-center justify-center font-bold transition-colors ${
                            isSelected
                              ? 'bg-emerald-600 text-white shadow-xs'
                              : isAvailable && !isMaintenance
                              ? 'border-2 border-slate-300 bg-white'
                              : 'border border-slate-300 bg-slate-200 text-slate-400'
                          }`}
                        >
                          {isSelected && <Check className="w-4 h-4 stroke-[3]" />}
                        </div>
                      </div>

                      {/* Bike image */}
                      <img
                        src={b.imageUrl}
                        alt={b.name}
                        className="w-16 h-16 rounded-xl object-cover border border-slate-200 shrink-0"
                      />

                      <div className="flex-1 min-w-0 pr-7">
                        <div className="flex items-center gap-1.5 mb-1">
                          <span className="text-[10px] font-mono font-extrabold uppercase px-1.5 py-0.5 rounded bg-slate-900 text-white">
                            {b.licenseNumber}
                          </span>
                          <span
                            className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                              !isAvailable
                                ? 'bg-rose-100 text-rose-800'
                                : isMaintenance
                                ? 'bg-slate-200 text-slate-700'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {!isAvailable ? 'Terpakai di Jam Ini' : isMaintenance ? 'Perbaikan' : 'Ready Gowes'}
                          </span>
                        </div>

                        <h4 className="font-extrabold text-slate-900 truncate">{b.name}</h4>
                        {currentRole === 'admin' && isAvailable && avail?.nextBooking && (
                          <div className="mt-1 flex items-start gap-1.5 rounded-lg border border-orange-300 bg-orange-100 px-2 py-1.5 text-[10px] font-semibold leading-snug text-orange-950">
                            <Info className="mt-0.5 h-3 w-3 shrink-0 text-orange-700" />
                            <span>
                              Booking lagi pukul <strong>{avail.nextBooking.startTime} WIB</strong> — sepeda wajib kembali sebelum waktu ini.
                            </span>
                          </div>
                        )}
                        <p className="text-[11px] text-slate-500 truncate">{b.gearSystem} • {b.frameSize}</p>

                        {!isCustomer ? (
                          <div className="mt-1 text-[11px] font-bold text-emerald-700">
                            {formatRupiah(b.pricePerHour)}/jam
                          </div>
                        ) : (
                          <div className="mt-1 text-[10px] font-bold text-emerald-700 flex items-center gap-1">
                            {isAvailable && !isMaintenance ? (
                              <>
                                <CheckCircle className="w-3 h-3 text-emerald-600" />
                                <span>Unit Siap Dipakai</span>
                              </>
                            ) : (
                              <span className="text-rose-600 font-medium">Tidak tersedia di jam ini</span>
                            )}
                          </div>
                        )}

                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Selected Pills Summary */}
              {selectedBikeIds.length > 0 && (
                <div className="p-3 bg-slate-100 rounded-2xl flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 overflow-x-auto scrollbar-none py-0.5">
                    <span className="font-bold text-slate-700 shrink-0">Terpilih:</span>
                    {selectedBikes.map(sb => (
                      <span
                        key={sb.id}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-slate-300 font-bold text-slate-900 shrink-0"
                      >
                        <span>{sb.licenseNumber} - {sb.name}</span>
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            handleToggleBike(sb.id);
                          }}
                          className="hover:text-rose-600 ml-1 cursor-pointer font-bold"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                  <span className="font-extrabold text-emerald-700 shrink-0 text-sm">
                    {selectedBikeIds.length} Unit
                  </span>
                </div>
              )}

              {/* FOOTER STEP 3 */}
              <div className="pt-4 border-t border-slate-200 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setCurrentStep(2)}
                  className="px-4 py-2.5 text-xs text-slate-600 hover:text-slate-900 font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Kembali (Atur Jam)</span>
                </button>
                <button
                  type="button"
                  onClick={handleProceedToStep4}
                  disabled={selectedBikeIds.length === 0}
                  className={`px-5 py-2.5 rounded-xl text-xs font-extrabold flex items-center gap-2 shadow-md transition-all cursor-pointer ${
                    selectedBikeIds.length > 0
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-slate-300 text-slate-500 cursor-not-allowed'
                  }`}
                >
                  <span>Lanjut: Tambahan &amp; Konfirmasi ({selectedBikeIds.length} Sepeda)</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : (
            /* ========================================================= */
            /* LANGKAH 4: TAMBAHAN YANG LAINNYA (ADDONS & KONFIRMASI)    */
            /* ========================================================= */
            <div className="space-y-4">
              {/* Header Box */}
              <div className="bg-slate-900 text-white rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div>
                  <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">
                    Penyewa &amp; Unit Terpilih:
                  </span>
                  <p className="font-bold text-sm text-amber-300">
                    {customerName} <span className="text-slate-300 font-normal">({customerPhone})</span>
                  </p>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    {selectedBikes.length} Unit • {formatDateIndo(startDate)} mulai {startTime} WIB
                  </p>
                </div>
                <div className="flex items-center gap-2 self-start sm:self-auto">
                  <button
                    type="button"
                    onClick={() => setCurrentStep(1)}
                    className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-[11px] font-bold transition-colors cursor-pointer"
                  >
                    Ubah Data
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrentStep(3)}
                    className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-[11px] font-bold transition-colors cursor-pointer"
                  >
                    Ubah Sepeda
                  </button>
                </div>
              </div>

              {/* MENU BIAYA TAMBAHAN OPSIONAL (ADDONS - FLAT SEKALI SEWA) */}
              <div className="bg-emerald-50/60 border border-emerald-200 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <PackagePlus className="w-4 h-4 text-emerald-700" />
                    <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-950">
                      Menu Tambahan Opsional (Addons)
                    </span>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-200 text-emerald-900">
                    Biaya flat per unit
                  </span>
                </div>
                <p className="text-[11px] text-slate-600">
                  Pilih perlengkapan untuk setiap sepeda. Harga tambahan bukan per jam dan berlaku sekali sewa per unit.
                </p>

                <div className="space-y-3 pt-1">
                  {selectedBikes.map(selectedBike => (
                    <div key={selectedBike.id} className="rounded-xl border border-emerald-200 bg-white p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-slate-900">{selectedBike.name}</span>
                        <span className="text-[10px] font-bold text-emerald-700">
                          Tambahan {formatRupiah(getBikeAddonTotal(selectedBike.id))}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {OFFICIAL_ADDONS.map(addon => {
                          const currentQty = selectedAddons[selectedBike.id]?.[addon.id] || 0;
                          const totalAssigned = selectedBikeIds.reduce(
                            (sum, bikeId) => sum + (selectedAddons[bikeId]?.[addon.id] || 0),
                            0
                          );
                          const availability = getAddonAvailability(addon.id);
                          const isStockEmpty = availability.availableStock === 0;
                          const isMax = totalAssigned >= availability.availableStock;
                          const remainingSelectableStock = Math.max(
                            0,
                            availability.availableStock - totalAssigned
                          );

                          return (
                            <div
                              key={addon.id}
                              className={`p-3 rounded-xl border flex items-center justify-between transition-all ${
                                isStockEmpty
                                  ? 'bg-slate-50 border-slate-200 opacity-70'
                                  : currentQty > 0
                                  ? 'bg-white border-emerald-400 shadow-2xs'
                                  : 'bg-white/80 border-slate-200'
                              }`}
                            >
                              <div>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-sm">{addon.icon}</span>
                                  <span className="text-xs font-bold text-slate-900">{addon.name}</span>
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  <span className="font-extrabold text-emerald-700 font-mono">
                                    {formatRupiah(addon.price)} <span className="text-[10px] font-normal text-slate-400">/sewa</span>
                                  </span>
                                  {isStockEmpty ? (
                                    <span className="text-[10px] font-bold text-rose-600 ml-1.5">
                                      Stok habis
                                    </span>
                                  ) : (
                                    <span className="text-[10px] text-slate-400 ml-1.5">
                                      (sisa {remainingSelectableStock}/{addon.maxStock} tersedia)
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
                                <button
                                  type="button"
                                  onClick={() => handleUpdateAddonQty(selectedBike.id, addon.id, -1)}
                                  disabled={currentQty === 0}
                                  className={`w-6 h-6 rounded-lg flex items-center justify-center font-bold text-xs transition-colors ${
                                    currentQty === 0
                                      ? 'text-slate-300 cursor-not-allowed'
                                      : 'bg-white text-slate-800 hover:bg-slate-200 shadow-2xs cursor-pointer'
                                  }`}
                                >
                                  <Minus className="w-3 h-3" />
                                </button>
                                <span className="w-6 text-center font-mono font-bold text-xs text-slate-900">
                                  {currentQty}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleUpdateAddonQty(selectedBike.id, addon.id, 1)}
                                  disabled={isMax || isStockEmpty}
                                  className={`w-6 h-6 rounded-lg flex items-center justify-center font-bold text-xs transition-colors ${
                                    isMax || isStockEmpty
                                      ? 'text-slate-300 cursor-not-allowed'
                                      : 'bg-white text-emerald-700 hover:bg-emerald-100 shadow-2xs cursor-pointer'
                                  }`}
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Rincian Barang Titipan */}
              {notes.trim() && (
                <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-2xl text-xs space-y-1">
                  <span className="font-bold text-blue-950 block text-[11px] uppercase flex items-center gap-1.5">
                    <Luggage className="w-3.5 h-3.5 text-blue-600" />
                    Barang Titipan di Outlet:
                  </span>
                  <p className="text-blue-900 font-medium text-[12px]">{notes.trim()}</p>
                </div>
              )}

              {/* Staff/Admin: Pricing & Profit Sharing Breakdown */}
              {!isCustomer && (
                <div className="border border-slate-200 rounded-2xl p-4 bg-slate-900 text-white space-y-3 text-xs">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                    <span className="font-bold text-amber-400">Rincian Tarif Resmi Toko (Staf &amp; Owner):</span>
                    <span className="text-[11px] text-slate-400">
                      {rateInfo.label} ({formatRupiah(rateInfo.ratePerHour)}/jam)
                    </span>
                  </div>

                  <div className="space-y-1.5 text-slate-300">
                    <p className="text-slate-300">
                      Durasi sewa dicatat sampai waktu pengembalian. Biaya dihitung proporsional per menit berdasarkan tarif per jam.
                    </p>
                    {selectedBikes.flatMap(selectedBike =>
                      getBikeAddonList(selectedBike.id).map(addon => (
                        <div key={`${selectedBike.id}-${addon.id}`} className="flex justify-between gap-2 text-amber-200">
                          <span>{selectedBike.name} — {addon.name} x{addon.quantity}</span>
                          <span className="font-bold">{formatRupiah(addon.price * addon.quantity)}</span>
                        </div>
                      ))
                    )}
                    <div className="flex justify-between items-center pt-2 border-t border-slate-800 text-sm">
                      <span className="font-bold text-white">Total tambahan:</span>
                      <span className="font-black text-emerald-400 text-base">{formatRupiah(grandTotalAddonCost)}</span>
                    </div>
                  </div>

                  {/* Payment Method Selector for Admin/Staff */}
                  <div className="pt-2 border-t border-slate-800 flex items-center justify-between">
                    <span className="text-slate-400 text-[11px]">Metode Pembayaran:</span>
                    <select
                      value={paymentMethod}
                      onChange={e => setPaymentMethod(e.target.value as PaymentMethod)}
                      className="bg-slate-800 text-white border border-slate-700 rounded-lg px-2.5 py-1 text-xs font-bold"
                    >
                      <option value="bayar_nanti">Bayar di Akhir (Saat Pengembalian)</option>
                      <option value="cash">Tunai (Cash di Awal)</option>
                      <option value="qris">QRIS</option>
                      <option value="transfer">Transfer Bank</option>
                    </select>
                  </div>
                </div>
              )}

              {/* Customer: SOP & ACC Notice (Estimasi Biaya Dihilangkan) */}
              {isCustomer && (
                <div className="bg-emerald-50 border border-emerald-300 rounded-2xl p-4 text-xs space-y-2 text-emerald-950">
                  <div className="flex items-center gap-2 font-extrabold">
                    <CheckCircle className="w-4 h-4 text-emerald-600" />
                    <span>SOP Pembayaran &amp; Persetujuan Pesanan</span>
                  </div>
                  <p className="text-slate-600 leading-relaxed text-[11px]">
                    Setelah Anda menekan tombol di bawah, pesanan akan <strong>otomatis tersimpan ke sistem Kravent Bike</strong> dan membuka chat WhatsApp Admin untuk di-ACC.
                  </p>
                  <div className="p-2.5 bg-white border border-emerald-200 rounded-xl flex items-center justify-between text-[11px]">
                    <span className="text-slate-600">Sistem Pembayaran:</span>
                    <span className="font-extrabold text-emerald-800">Bayar di Akhir (Saat Pengembalian Sepeda)</span>
                  </div>
                </div>
              )}

              {/* FOOTER STEP 4 */}
              <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setCurrentStep(3)}
                  className="px-4 py-2.5 text-xs text-slate-600 hover:text-slate-900 font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Kembali (Pilih Sepeda)</span>
                </button>

                {isCustomer ? (
                  <button
                    type="button"
                    onClick={handleCustomerSendWhatsApp}
                    disabled={isSubmitting || selectedBikes.length === 0}
                    className="px-6 py-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-2 shadow-lg transition-all cursor-pointer"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>{isSubmitting ? 'Menyimpan...' : 'Kirim Pesanan ke WhatsApp Admin (Menunggu ACC) ➔'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleSubmitAdminMultiBooking}
                    disabled={isSubmitting || selectedBikes.length === 0}
                    className="px-6 py-3 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-2 shadow-lg transition-all cursor-pointer"
                  >
                    <CheckCircle className="w-4 h-4 text-emerald-400" />
                    <span>{isSubmitting ? 'Menyimpan...' : `Simpan Booking (${selectedBikes.length} Sepeda)`}</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
