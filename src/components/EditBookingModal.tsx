import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  Bike as BikeIcon,
  Calendar,
  Clock,
  User,
  Phone,
  CreditCard,
  AlertTriangle,
  CheckCircle2,
  Save,
  ShieldAlert,
  DollarSign,
  Zap,
  RefreshCw,
  Sparkles,
  Plus,
  Minus
} from 'lucide-react';
import { Booking, BookingStatus, Bike, PaymentMethod, BookingAddonItem } from '../types';
import { useApp } from '../context/AppContext';
import { formatRupiah, formatDateIndo } from '../utils/formatters';
import { getDateRateInfo, calculateRentalCharge } from '../utils/pricingUtils';
import { OFFICIAL_ADDONS } from '../data/addons';
import { canManageOperations } from '../utils/rolePermissions';
import { getBookingAddonTotal } from '../utils/bookingUtils';
import {
  checkBikeBookingConflict,
  getSessionForTime,
  getTodayDateStr,
  MAX_BOOKING_START_TIME,
} from '../utils/scheduleUtils';

interface EditBookingModalProps {
  booking: Booking;
  groupBookings?: Booking[];
  availableBikesToAdd?: Bike[];
  isAddingBike?: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  onSelectGroupBooking?: (booking: Booking) => void;
  onAddBikeToGroup?: (bikeId: string) => Promise<void>;
  onApproveBooking?: (booking: Booking) => void;
  onStartBooking?: (booking: Booking) => void;
  onReturnBooking?: (booking: Booking) => void;
  onSwapBike?: (booking: Booking) => void;
  onCancelBooking?: (booking: Booking) => void;
  onShowReceipt?: (booking: Booking) => void;
  onReturnGroup?: () => void;
}

export const EditBookingModal: React.FC<EditBookingModalProps> = ({
  booking,
  groupBookings = [],
  availableBikesToAdd = [],
  isAddingBike = false,
  onClose,
  onSuccess,
  onSelectGroupBooking,
  onAddBikeToGroup,
  onApproveBooking,
  onStartBooking,
  onReturnBooking,
  onSwapBike,
  onCancelBooking,
  onShowReceipt,
  onReturnGroup,
}) => {
  const { bikes, bookings, updateBooking, swapBookingBike, currentRole } = useApp();
  const isAdmin = currentRole === 'admin';
  const isStaffOrAdmin = canManageOperations(currentRole);
  const officialAddonIds = new Set(OFFICIAL_ADDONS.map(addon => addon.id));
  const [addonQuantities, setAddonQuantities] = useState<Record<string, number>>(() =>
    (booking.addons || []).reduce<Record<string, number>>((quantities, addon) => {
      if (officialAddonIds.has(addon.id)) quantities[addon.id] = addon.quantity;
      return quantities;
    }, {})
  );
  const [showAddBikeForm, setShowAddBikeForm] = useState(false);
  const [selectedBikeToAdd, setSelectedBikeToAdd] = useState('');
  const [groupActionError, setGroupActionError] = useState('');

  useEffect(() => {
    if (!selectedBikeToAdd || !availableBikesToAdd.some(bike => bike.id === selectedBikeToAdd)) {
      setSelectedBikeToAdd(availableBikesToAdd[0]?.id || '');
    }
  }, [availableBikesToAdd, selectedBikeToAdd]);

  // Helper waktu real-time sistem saat ini
  const getRealTimeNow = () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    return {
      dateStr: `${year}-${month}-${day}`,
      timeStr: `${hours}:${minutes}`,
      boundedTimeStr: hours < '06' ? '06:00' : hours > '21' ? '21:00' : `${hours}:${minutes}`
    };
  };

  const realTimeNow = getRealTimeNow();
  const getBookingGroupCode = (item: Booking) =>
    item.groupBookingCode ||
    item.notes?.match(/(?:^|\s)\(?Rombongan \d+\/\d+ - (GRP-\d{4}-\d{3})\)?$/i)?.[1];
  const bookingGroupCode = getBookingGroupCode(booking);
  const groupScheduleBookings = useMemo(() => {
    if (bookingGroupCode) {
      return bookings.filter(item => getBookingGroupCode(item) === bookingGroupCode);
    }
    return groupBookings.length > 1 ? groupBookings : [booking];
  }, [bookingGroupCode, bookings, groupBookings, booking]);

  const sharedBooking = groupScheduleBookings.length > 1
    ? groupScheduleBookings.reduce(
        (earliest, item) =>
          new Date(item.createdAt).getTime() < new Date(earliest.createdAt).getTime() ? item : earliest,
        groupScheduleBookings[0]
      )
    : booking;

  // State Form Edit
  const [bikeId, setBikeId] = useState(booking.bikeId);
  const [startDate, setStartDate] = useState(sharedBooking.startDate);
  // Pastikan jam mulai baru berada di rentang operasional 06:00 s/d 21:00.
  const [startTime, setStartTime] = useState(() => {
    if (sharedBooking.startTime < '06:00') return '06:00';
    return sharedBooking.startTime > MAX_BOOKING_START_TIME ? MAX_BOOKING_START_TIME : sharedBooking.startTime;
  });
  const [status, setStatus] = useState<BookingStatus>(
    booking.status === 'aktif' ? 'sedang di luar' : booking.status
  );
  const [actualStartDate, setActualStartDate] = useState(booking.actualStartDate || '');
  const [actualStartTime, setActualStartTime] = useState(booking.actualStartTime || '');

  // Customer Data
  const [customerName, setCustomerName] = useState(booking.customerName);
  const [customerPhone, setCustomerPhone] = useState(booking.customerPhone);
  const [idCardNumber, setIdCardNumber] = useState(booking.idCardNumber || '');
  const [notes, setNotes] = useState(booking.notes || '');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(booking.paymentMethod);
  const [paymentStatus, setPaymentStatus] = useState<'lunas' | 'belum_lunas'>(booking.paymentStatus);

  // Late return / jam kepulangan (default ke waktu real-time jika berstatus selesai)
  const [actualReturnDate, setActualReturnDate] = useState(
    booking.actualReturnDate || realTimeNow.dateStr
  );
  const [actualReturnTime, setActualReturnTime] = useState(
    booking.actualReturnTime || realTimeNow.timeStr
  );
  const [returnNotes, setReturnNotes] = useState(booking.returnNotes || '');

  // Sinkronkan Tanggal & Jam Mulai Ambil ke Waktu Saat Ini
  const syncStartPickupToRealTime = () => {
    const rt = getRealTimeNow();
    setStartDate(rt.dateStr);
    setStartTime(rt.boundedTimeStr);
  };

  // Otomatis sinkronkan jam kepulangan menjadi real-time saat status diubah menjadi selesai
  const handleSetStatus = (newStatus: BookingStatus) => {
    if (
      newStatus === 'selesai' &&
      !actualStartDate &&
      !actualStartTime &&
      booking.status !== 'aktif'
    ) {
      window.alert('Catat waktu mulai dengan tombol Mulai sebelum menyelesaikan booking.');
      return;
    }

    setStatus(newStatus);
    if (newStatus === 'sedang di luar' && !actualStartTime) {
      const rt = getRealTimeNow();
      setActualStartDate(rt.dateStr);
      setActualStartTime(rt.timeStr);
    }
    if (newStatus === 'selesai') {
      const rt = getRealTimeNow();
      setActualReturnDate(rt.dateStr);
      setActualReturnTime(rt.timeStr);
      setPaymentStatus('lunas'); // transaksi beres pembayaran lunas
    }
  };

  const syncToCurrentRealTime = () => {
    const rt = getRealTimeNow();
    setActualReturnDate(rt.dateStr);
    setActualReturnTime(rt.timeStr);
  };

  const selectedBike = bikes.find(b => b.id === bikeId) || bikes[0];
  const availableBikesForBooking = bikes.filter(bike => {
    if (bike.id === booking.bikeId) return true;
    if (bike.status === 'maintenance') return false;
    return !checkBikeBookingConflict(
      bike.id,
      startDate,
      startTime,
      startTime,
      bookings,
      bike,
      booking.id
    ).hasConflict;
  });
  const addonStockUsageMap = useMemo(() => {
    const usage: Record<string, number> = {};
    OFFICIAL_ADDONS.forEach(addon => {
      usage[addon.id] = 0;
    });

    bookings.forEach(item => {
      if (
        item.id === booking.id ||
        item.status === 'selesai' ||
        item.status === 'dibatalkan'
      ) return;

      item.addons?.forEach(addon => {
        usage[addon.id] = (usage[addon.id] || 0) + addon.quantity;
      });
    });

    return usage;
  }, [bookings, booking.id]);

  const selectedOfficialAddons: BookingAddonItem[] = OFFICIAL_ADDONS.flatMap(addon => {
    const quantity = addonQuantities[addon.id] || 0;
    return quantity > 0
      ? [{ id: addon.id, name: addon.name, price: addon.price, quantity }]
      : [];
  });
  const preservedAddons = (booking.addons || []).filter(addon => !officialAddonIds.has(addon.id));
  const legacyAddon = !booking.addons?.length && (booking.addonTotalCost || 0) > 0
    ? [{
        id: 'legacy_addons',
        name: 'Tambahan booking sebelumnya',
        price: booking.addonTotalCost || 0,
        quantity: 1,
      }]
    : [];
  const updatedAddons = [...preservedAddons, ...legacyAddon, ...selectedOfficialAddons];
  const updatedAddonTotal = updatedAddons.reduce(
    (total, addon) => total + addon.price * addon.quantity,
    0
  );

  // Tarif sewa dihitung berdasarkan waktu mulai dan pengembalian aktual.
  const rentalStartDate = actualStartDate || startDate;
  const rentalStartTime = actualStartTime || startTime;
  const rateInfo = getDateRateInfo(rentalStartDate);
  const rentalCharge = calculateRentalCharge(
    rentalStartDate,
    rentalStartTime,
    actualReturnDate,
    actualReturnTime,
    rateInfo.ratePerHour || selectedBike.pricePerHour
  );
  const baseRentalCost = status === 'selesai' ? rentalCharge.totalPrice : 0;
  const finalTotalPrice = status === 'selesai'
    ? baseRentalCost + updatedAddonTotal
    : 0;

  // Jadwal yang diubah pada grup harus tersedia untuk seluruh unit.
  const conflictCheck = useMemo(() => {
    const bookingsToCheck = isAdmin && groupScheduleBookings.length > 1 ? groupScheduleBookings : [booking];
    const conflicts = bookingsToCheck.map(item => {
      const targetBikeId = item.id === booking.id ? bikeId : item.bikeId;
      const targetBike = bikes.find(bike => bike.id === targetBikeId);
      return checkBikeBookingConflict(
        targetBikeId,
        startDate,
        startTime,
        startTime,
        bookings,
        targetBike,
        item.id
      );
    });

    return conflicts.find(conflict => conflict.hasConflict) || { hasConflict: false };
  }, [isAdmin, groupScheduleBookings, booking, bikeId, startDate, startTime, bookings, bikes]);

  const [errorMessage, setErrorMessage] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const handleSave = async () => {
    if (isSaving) return;
    if (!isAdmin) {
      if (bikeId === booking.bikeId) {
        setErrorMessage('Pilih sepeda lain untuk menukar unit booking.');
        return;
      }
      if (conflictCheck.hasConflict) {
        setErrorMessage(conflictCheck.message || 'Sepeda bentrok dengan transaksi lain.');
        return;
      }

      setIsSaving(true);
      try {
        const staffName = currentRole === 'karyawan' ? 'Karyawan Shift' : 'Staff Kravent Bike';
        await swapBookingBike(booking.id, bikeId, staffName);
        onClose();
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Gagal menukar sepeda.');
      } finally {
        setIsSaving(false);
      }
      return;
    }

    if (!customerPhone.trim()) {
      setErrorMessage('Nomor WhatsApp pelanggan wajib diisi sebelum menyimpan perubahan.');
      return;
    }

    if (status === 'selesai' && !rentalCharge.isValid) {
      setErrorMessage('Waktu pengembalian tidak boleh lebih awal dari waktu mulai sewa.');
      return;
    }

    if (conflictCheck.hasConflict) {
      setErrorMessage(conflictCheck.message || 'Waktu atau sepeda bentrok dengan transaksi lain.');
      return;
    }

    setIsSaving(true);
    try {
      const bookingFields: Partial<Booking> = {
        bikeId,
        bikeName: selectedBike.name,
        bikeImage: selectedBike.imageUrl,
        startDate,
        startTime,
        bookingSession: getSessionForTime(startTime) === 'pagi' ? 'pagi' : 'siang',
        endDate: status === 'selesai' ? actualReturnDate : startDate,
        endTime: status === 'selesai' ? actualReturnTime : '',
        durationType: 'jam',
        durationValue: status === 'selesai' ? rentalCharge.durationHours : 0,
        actualStartDate: actualStartDate || booking.actualStartDate,
        actualStartTime: actualStartTime || booking.actualStartTime,
        totalPrice: baseRentalCost,
        addons: updatedAddons,
        addonTotalCost: updatedAddonTotal,
        status,
        customerName,
        customerPhone,
        idCardNumber,
        notes,
        paymentMethod,
        paymentStatus,
        ...(status === 'selesai'
          ? {
              actualReturnDate,
              actualReturnTime,
              lateMinutes: 0,
              lateExtraHours: 0,
              lateFee: 0,
              finalTotalPrice,
              returnNotes,
              returnedAt: `${actualReturnDate}T${actualReturnTime}:00`,
            }
          : {}),
      };
      const affectedBookings = isAdmin && groupScheduleBookings.length > 1 ? groupScheduleBookings : [booking];
      await Promise.all(affectedBookings.map(item =>
        updateBooking(item.id, item.id === booking.id
          ? bookingFields
          : {
              startDate,
              startTime,
              bookingSession: getSessionForTime(startTime) === 'pagi' ? 'pagi' : 'siang',
              ...(item.status === 'selesai' ? {} : { endDate: startDate }),
            }
        )
      ));

      if (onSuccess) onSuccess();
      onClose();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Gagal menyimpan perubahan.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white rounded-3xl max-w-2xl w-full shadow-2xl overflow-hidden border border-slate-200 my-auto flex flex-col max-h-[95vh]">
        {/* Header */}
        <div className="bg-slate-900 text-white p-5 sm:p-6 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center font-bold border border-amber-500/30">
              <BikeIcon className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-extrabold text-base sm:text-lg text-white">
                  {isAdmin ? 'Edit Booking' : 'Tukar Unit Sepeda'}
                </h2>
                <span className="text-xs px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 font-mono font-bold">
                  {booking.bookingCode}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                {isAdmin
                  ? 'Ubah tanggal, unit sepeda, dan tambahan opsional booking.'
                  : 'Pilih sepeda pengganti untuk booking ini.'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="p-5 sm:p-6 space-y-5 overflow-y-auto">
          {/* Conflict Warning Banner */}
          {conflictCheck.hasConflict && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl flex items-start gap-3 text-rose-800">
              <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <strong className="block text-xs font-bold">
                  ⛔ BENTROK TRANSAKSI TERDETEKSI:
                </strong>
                <p className="text-xs text-rose-700 mt-0.5 leading-relaxed">
                  {conflictCheck.message}
                </p>
                <span className="text-[11px] text-rose-600 mt-1 block">
                  Pilih unit sepeda lain atau geser jam agar tidak tumpang tindih.
                </span>
              </div>
            </div>
          )}

          {errorMessage && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700">
              {errorMessage}
            </div>
          )}

          {groupScheduleBookings.length > 1 && (
            <section className="space-y-3 rounded-2xl border border-violet-200 bg-violet-50/60 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-violet-950">
                    Booking Grup — {groupScheduleBookings[0].customerName}
                  </h3>
                  <p className="text-[11px] text-slate-600">
                    {groupScheduleBookings.length} unit dalam satu booking. Pengelolaan unit dan tambahan ada di sini.
                  </p>
                </div>
                {groupScheduleBookings.some(item => item.status === 'sedang di luar' || item.status === 'aktif') &&
                  onReturnGroup && (
                    <button
                      type="button"
                      onClick={onReturnGroup}
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700"
                    >
                      Kembalikan Semua Unit
                    </button>
                  )}
              </div>

              {groupActionError && (
                <p className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700">
                  {groupActionError}
                </p>
              )}

              <div className="space-y-2">
                {groupScheduleBookings.map(item => (
                  <div key={item.id} className="rounded-xl border border-violet-100 bg-white p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <img
                          src={item.bikeImage}
                          alt={item.bikeName}
                          className="h-10 w-10 rounded-lg border border-slate-200 object-cover"
                        />
                        <div className="min-w-0">
                          <div className="truncate text-xs font-bold text-slate-900">
                            {item.bikeName}
                            <span className="ml-1 font-mono text-[10px] font-medium text-slate-500">
                              {item.bookingCode}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {formatDateIndo(item.startDate)} • {item.actualStartTime || item.startTime} WIB
                            {item.status === 'selesai' && item.actualReturnTime
                              ? ` • Kembali ${item.actualReturnTime} WIB`
                              : ''}
                          </div>
                          <div className="text-[10px] font-semibold text-slate-600">
                            {item.addons?.length ? item.addons.map(addon => (
                              <div key={addon.id}>
                                {addon.name} x{addon.quantity} • {formatRupiah(addon.price * addon.quantity)}
                              </div>
                            )) : getBookingAddonTotal(item) > 0
                              ? `Tambahan booking lama: ${formatRupiah(getBookingAddonTotal(item))}`
                              : 'Tidak ada tambahan'}
                          </div>
                        </div>
                      </div>
                      <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-bold text-slate-700">
                        {item.status}
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {isAdmin && onSelectGroupBooking && item.id !== booking.id && (
                        <button
                          type="button"
                          onClick={() => onSelectGroupBooking(item)}
                          className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[10px] font-bold text-amber-900 hover:bg-amber-100"
                        >
                          Edit Unit
                        </button>
                      )}
                      {item.status === 'pending' && onApproveBooking && (
                        <button
                          type="button"
                          onClick={() => onApproveBooking(item)}
                          className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-emerald-700"
                        >
                          ACC
                        </button>
                      )}
                      {item.status === 'booking' && onStartBooking && (
                        <button
                          type="button"
                          onClick={() => onStartBooking(item)}
                          className="rounded-lg bg-sky-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-sky-700"
                        >
                          Mulai
                        </button>
                      )}
                      {(item.status === 'sedang di luar' || item.status === 'aktif') && onReturnBooking && (
                        <button
                          type="button"
                          onClick={() => onReturnBooking(item)}
                          className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-emerald-700"
                        >
                          Kembalikan
                        </button>
                      )}
                      {(item.status === 'pending' || item.status === 'booking' ||
                        item.status === 'sedang di luar' || item.status === 'aktif') && item.id !== booking.id && onSwapBike && (
                        <button
                          type="button"
                          onClick={() => onSwapBike(item)}
                          className="rounded-lg bg-amber-500 px-2.5 py-1 text-[10px] font-bold text-slate-950 hover:bg-amber-600"
                        >
                          Tukar Unit
                        </button>
                      )}
                      {(item.status === 'pending' || item.status === 'booking' ||
                        item.status === 'sedang di luar' || item.status === 'aktif') && onCancelBooking && (
                        <button
                          type="button"
                          onClick={() => onCancelBooking(item)}
                          className="rounded-lg bg-rose-500 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-rose-600"
                        >
                          Batal
                        </button>
                      )}
                      {onShowReceipt && (
                        <button
                          type="button"
                          onClick={() => onShowReceipt(item)}
                          className="rounded-lg bg-slate-100 px-2.5 py-1 text-[10px] font-bold text-slate-700 hover:bg-slate-200"
                        >
                          Lihat Resi
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {isStaffOrAdmin && groupScheduleBookings.some(item =>
                item.status === 'pending' || item.status === 'booking' ||
                item.status === 'sedang di luar' || item.status === 'aktif'
              ) && onAddBikeToGroup && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-extrabold text-emerald-950">Tambahkan Sepeda</h4>
                      <p className="text-[10px] text-slate-600">
                        Sepeda baru mengikuti jadwal grup atau mulai disewa sekarang jika grup sedang aktif.
                      </p>
                    </div>
                    {!showAddBikeForm && (
                      <button
                        type="button"
                        onClick={() => setShowAddBikeForm(true)}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[10px] font-bold text-white hover:bg-emerald-700"
                      >
                        Tambah Sepeda
                      </button>
                    )}
                  </div>
                  {showAddBikeForm && (
                    <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                      <select
                        value={selectedBikeToAdd}
                        onChange={event => setSelectedBikeToAdd(event.target.value)}
                        disabled={isAddingBike || availableBikesToAdd.length === 0}
                        className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800"
                      >
                        {availableBikesToAdd.length === 0 ? (
                          <option value="">Tidak ada sepeda yang tersedia untuk jadwal ini</option>
                        ) : availableBikesToAdd.map(bike => (
                          <option key={bike.id} value={bike.id}>
                            {bike.name} ({bike.licenseNumber})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={isAddingBike || !selectedBikeToAdd || availableBikesToAdd.length === 0}
                        onClick={async () => {
                          setGroupActionError('');
                          try {
                            await onAddBikeToGroup(selectedBikeToAdd);
                            setShowAddBikeForm(false);
                          } catch (error) {
                            setGroupActionError(error instanceof Error ? error.message : 'Gagal menambahkan sepeda.');
                          }
                        }}
                        className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isAddingBike ? 'Menyimpan...' : 'Simpan Sepeda'}
                      </button>
                      <button
                        type="button"
                        disabled={isAddingBike}
                        onClick={() => setShowAddBikeForm(false)}
                        className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
                      >
                        Batal
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-between border-t border-violet-200 pt-2 text-xs font-extrabold text-violet-950">
                <span>Total tambahan grup</span>
                <span>
                  {formatRupiah(groupScheduleBookings.reduce((total, item) => total + getBookingAddonTotal(item), 0))}
                </span>
              </div>
            </section>
          )}

          {/* Section 1: Ganti Unit Sepeda */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-800">
              1. Pilih / Ganti Unit Sepeda:
            </label>
            <select
              value={bikeId}
              onChange={event => {
                setBikeId(event.target.value);
                setErrorMessage('');
              }}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-800"
            >
              {availableBikesForBooking.map(bike => (
                <option key={bike.id} value={bike.id}>
                  {bike.name} ({bike.licenseNumber})
                </option>
              ))}
            </select>
          </div>

          {!isAdmin && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              Fitur edit tanggal dan tambahan booking hanya dapat digunakan oleh Admin.
            </p>
          )}

          {isAdmin && (
          <>
          {/* Section 2: Ganti Tanggal dan Jam Mulai */}
          <div className="space-y-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <label className="block text-xs font-bold text-slate-800">
                2. Tanggal & Jam Mulai Ambil {groupScheduleBookings.length > 1 ? 'Semua Unit' : 'Unit'}:
                </label>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                  rateInfo.isWeekend || rateInfo.isHoliday
                    ? 'bg-amber-50 text-amber-800 border-amber-300'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-300'
                }`}>
                  {rateInfo.isHoliday
                    ? `🎉 ${rateInfo.holidayName} (Rp 10.000/jam)`
                    : rateInfo.isWeekend
                    ? '🏖️ Weekend (Rp 10.000/jam)'
                    : '💼 Hari Biasa (Rp 8.000/jam)'}
                </span>
              </div>

              <button
                type="button"
                onClick={syncStartPickupToRealTime}
                className="px-2.5 py-1 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-[11px] font-bold text-slate-700 shadow-2xs transition-all flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
                title="Samakan tanggal mulai dan jam ambil dengan waktu sekarang"
              >
                <Zap className="w-3.5 h-3.5 text-amber-500" />
                <span>Samakan ke Waktu Sekarang (Real-Time)</span>
              </button>
            </div>
            {groupScheduleBookings.length > 1 && (
              <p className="text-[11px] font-semibold text-violet-800">
                Jadwal ini berlaku untuk semua {groupScheduleBookings.length} unit dalam booking grup.
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1 flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5 text-emerald-600" />
                  Tanggal Mulai / Ambil:
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={e => setStartDate(e.target.value)}
                  className="w-full px-3.5 py-2.5 sm:py-2 text-base sm:text-xs font-semibold border border-slate-300 rounded-xl bg-white focus:outline-emerald-500 shadow-2xs"
                  required
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1 flex items-center justify-between">
                  <span className="flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-emerald-600" />
                    Jam Mulai Ambil:
                  </span>
                  <span className="text-[10px] text-slate-400 font-normal">06:00 - 21:00</span>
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
                  className="w-full px-3.5 py-2.5 sm:py-2 text-base sm:text-xs font-semibold border border-slate-300 rounded-xl bg-white focus:outline-emerald-500 shadow-2xs font-mono font-bold"
                  required
                />
              </div>

            </div>

            {/* Quick Jam Buttons (06:00 - 21:00) */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-[11px]">
              <span className="text-[10px] text-slate-400 font-semibold shrink-0">Pilihan Jam (06:00 - 21:00):</span>
              {['06:00', '07:00', '08:00', '10:00', '13:00', '15:00', '17:00', '19:00', '21:00'].map(t => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setStartTime(t)}
                  className={`px-2 py-0.5 rounded-lg border text-[10px] font-bold transition-all shrink-0 ${
                    startTime === t
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between text-xs pt-2 border-t border-slate-200/80 gap-1">
              <span className="text-slate-600">
                Mulai sewa: <strong>{rentalStartDate} pukul {rentalStartTime} WIB</strong> • Durasi hingga pengembalian
              </span>
              <span className="font-extrabold text-emerald-700">
                {status === 'selesai'
                  ? `Durasi aktual ${rentalCharge.durationHours.toFixed(2)} jam • ${formatRupiah(baseRentalCost)}`
                  : `Tarif ${formatRupiah(rateInfo.ratePerHour)}/jam • dihitung saat pengembalian`}
              </span>
            </div>
          </div>

          {/* Tambahan Opsional */}
          <div className="space-y-3 rounded-2xl border border-violet-200 bg-violet-50/60 p-4">
            <div>
              <label className="block text-xs font-bold text-slate-800">
                Tambahan Opsional
              </label>
              <p className="mt-1 text-[11px] text-slate-500">
                Atur perlengkapan tambahan untuk booking ini. Stok aktif diperhitungkan.
              </p>
            </div>
            <div className="space-y-2">
              {OFFICIAL_ADDONS.map(addon => {
                const quantity = addonQuantities[addon.id] || 0;
                const available = Math.max(0, addon.maxStock - (addonStockUsageMap[addon.id] || 0));
                return (
                  <div key={addon.id} className="flex items-center justify-between gap-3 rounded-xl border border-violet-100 bg-white p-3">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-800">{addon.icon} {addon.name}</div>
                      <div className="text-[10px] text-slate-500">
                        {formatRupiah(addon.price)} / item • Stok tersedia: {available}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label={`Kurangi ${addon.name}`}
                        disabled={quantity === 0}
                        onClick={() => setAddonQuantities(current => ({
                          ...current,
                          [addon.id]: Math.max(0, (current[addon.id] || 0) - 1),
                        }))}
                        className="rounded-lg border border-slate-200 p-1.5 text-slate-600 disabled:opacity-40"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="w-5 text-center text-xs font-bold text-slate-800">{quantity}</span>
                      <button
                        type="button"
                        aria-label={`Tambah ${addon.name}`}
                        disabled={quantity >= available}
                        onClick={() => setAddonQuantities(current => ({
                          ...current,
                          [addon.id]: (current[addon.id] || 0) + 1,
                        }))}
                        className="rounded-lg border border-slate-200 p-1.5 text-slate-600 disabled:opacity-40"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="flex justify-between border-t border-violet-200 pt-2 text-xs font-bold text-violet-900">
              <span>Total tambahan</span>
              <span>{formatRupiah(updatedAddonTotal)}</span>
            </div>
          </div>

          {/* Section 3: Status Booking & Kepulangan */}
          <div className="space-y-3 bg-white p-4 rounded-2xl border border-slate-200">
            <label className="block text-xs font-bold text-slate-800">
              3. Status Booking & Pengembalian:
            </label>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {[
                { id: 'pending', label: 'Menunggu Persetujuan', color: 'border-sky-300 text-sky-800 bg-sky-50' },
                { id: 'booking', label: 'Booking', color: 'border-blue-300 text-blue-800 bg-blue-50' },
                { id: 'sedang di luar', label: 'Sedang di Luar', color: 'border-amber-300 text-amber-800 bg-amber-50' },
                { id: 'selesai', label: 'Selesai', color: 'border-emerald-300 text-emerald-800 bg-emerald-50' },
                { id: 'dibatalkan', label: 'Dibatalkan', color: 'border-slate-300 text-slate-700 bg-slate-50' },
                { id: 'dibatalkan', label: 'Dibatalkan', color: 'border-slate-300 text-slate-700 bg-slate-50' },
              ].map(st => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => handleSetStatus(st.id as BookingStatus)}
                  className={`py-2 px-2 text-xs font-bold rounded-xl border text-center transition-all cursor-pointer ${
                    status === st.id
                      ? `${st.color} ring-2 ring-slate-900/10 shadow-xs font-extrabold`
                      : 'border-slate-200 text-slate-600 bg-white hover:bg-slate-50'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>

            {/* Jika Status 'selesai': hitung biaya dari waktu mulai hingga pengembalian */}
            {status === 'selesai' && (
              <div className="mt-3 p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-2xl space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-extrabold text-emerald-950 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-emerald-700" />
                      Waktu Kepulangan & Hitungan Biaya:
                    </span>
                    <span className="text-[10px] text-slate-500 block">
                      Biaya sewa dihitung proporsional per menit berdasarkan tarif {formatRupiah(rateInfo.ratePerHour)}/jam.
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={syncToCurrentRealTime}
                    className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold shadow-xs transition-all flex items-center gap-1.5 cursor-pointer shrink-0"
                    title="Gunakan tanggal & jam real-time saat ini"
                  >
                    <Zap className="w-3.5 h-3.5 text-amber-300" />
                    <span>Set Real-Time Sekarang</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Tanggal Pengembalian (Real-Time):
                    </label>
                    <input
                      type="date"
                      value={actualReturnDate}
                      onChange={e => setActualReturnDate(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-xl bg-white focus:outline-emerald-500 shadow-2xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Jam Kepulangan (Real-Time):
                    </label>
                    <input
                      type="time"
                      value={actualReturnTime}
                      onChange={e => setActualReturnTime(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-xl bg-white focus:outline-emerald-500 shadow-2xs font-mono font-bold"
                    />
                  </div>
                </div>

                {/* Ringkasan Durasi dan Biaya Sewa */}
                <div className="p-3 bg-white rounded-xl border border-emerald-200 text-xs flex items-center justify-between shadow-2xs">
                  <div>
                    <span className="font-bold text-slate-800 block">
                      {rentalCharge.isValid
                        ? `Durasi aktual ${rentalCharge.durationHours} jam`
                        : '⚠️ Waktu pengembalian lebih awal dari waktu mulai sewa'}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Sewa: {formatRupiah(rentalCharge.totalPrice)} • dihitung per menit
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-slate-400 block uppercase font-bold">
                      Tarif per jam
                    </span>
                    <span className="font-black text-emerald-700 text-sm">
                      {formatRupiah(rateInfo.ratePerHour)}
                    </span>
                  </div>
                </div>

                <div className="p-2.5 bg-emerald-100/70 border border-emerald-300 rounded-xl text-[11px] text-emerald-900 font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>
                    Transaksi beres: Pendapatan senilai {formatRupiah(finalTotalPrice)} resmi masuk ke total omzet bisnis.
                  </span>
                </div>
              </div>
            )}

            {status !== 'selesai' && (
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-600 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                <span>
                  <strong>Catatan Omzet:</strong> Total pendapatan transaksi ini belum masuk ke laporan omzet sebelum unit sepeda dikembalikan dan berstatus selesai.
                </span>
              </div>
            )}
          </div>

          {/* Section 4: Data Pelanggan & Pembayaran */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Nama Penyewa:
              </label>
              <input
                type="text"
                value={customerName}
                onChange={e => setCustomerName(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl focus:outline-emerald-500 font-medium"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                No. WhatsApp Penyewa (Hanya Angka):
              </label>
              <input
                type="tel"
                inputMode="numeric"
                pattern="[0-9]*"
                value={customerPhone}
                onChange={e => {
                  const nextValue = e.target.value.replace(/\D/g, '');
                  if (e.target.value !== nextValue) {
                    alert('Nomor WhatsApp hanya boleh berisi angka. Huruf atau simbol tidak diperbolehkan.');
                  }
                  setCustomerPhone(nextValue);
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl focus:outline-emerald-500 font-medium"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Metode Pembayaran:
              </label>
              <select
                value={paymentMethod}
                onChange={e => {
                  const val = e.target.value as PaymentMethod;
                  setPaymentMethod(val);
                  if (val === 'bayar_nanti') {
                    setPaymentStatus('belum_lunas');
                  }
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white focus:outline-emerald-500 font-medium"
              >
                <option value="bayar_nanti">💳 Bayar Nanti (Saat Pengembalian)</option>
                <option value="cash">💵 Tunai (Cash)</option>
                <option value="qris">📱 QRIS</option>
                <option value="transfer">🏦 Transfer Bank</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Status Pembayaran:
              </label>
              <select
                value={paymentStatus}
                onChange={e => setPaymentStatus(e.target.value as any)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl bg-white focus:outline-emerald-500 font-medium"
              >
                <option value="lunas">Lunas</option>
                <option value="belum_lunas">Belum Lunas</option>
              </select>
            </div>
          </div>

          {/* Total Tagihan Akhir */}
          <div className="p-3.5 bg-slate-900 text-white rounded-2xl flex items-center justify-between">
            <div>
              <span className="text-xs text-slate-400 block font-medium">Total Tagihan Final:</span>
              <span className="text-[10px] text-slate-400 block">
                Sewa: {formatRupiah(baseRentalCost)}
              </span>
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md inline-block mt-1 ${
                status === 'selesai'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
              }`}>
                {status === 'selesai'
                  ? '✓ Dihitung ke Total Pendapatan'
                  : '⏳ Belum Masuk Total Pendapatan (Belum Selesai)'}
              </span>
            </div>
            <span className="text-xl sm:text-2xl font-black text-emerald-400">
              {formatRupiah(finalTotalPrice)}
            </span>
          </div>
          </>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 sm:p-5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-xl text-xs font-bold transition-colors cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={conflictCheck.hasConflict || isSaving}
            onClick={handleSave}
            className={`px-5 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shadow-xs cursor-pointer ${
              conflictCheck.hasConflict || isSaving
                ? 'bg-slate-400 text-white cursor-not-allowed'
                : 'bg-emerald-600 hover:bg-emerald-700 text-white'
            }`}
          >
            <Save className="w-4 h-4" />
            <span>{isSaving ? 'Menyimpan...' : isAdmin ? 'Simpan Perubahan' : 'Simpan Tukar Sepeda'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
