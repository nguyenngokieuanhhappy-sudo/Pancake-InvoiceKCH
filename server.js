// ============================================================
// PANCAKE INVOICE DASHBOARD - server.js
// Mục đích: gọi API Pancake POS để lấy TẤT CẢ hóa đơn phát sinh
// HÔM NAY (cả nháp lẫn đã phát hành), thống kê tổng quan +
// báo cáo theo sản phẩm. Gửi Telegram CHỈ KHI bấm nút thủ công.
// ============================================================

require("dotenv").config();
const express = require("express");
const fetch = require("node-fetch");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

const API_KEY = process.env.PANCAKE_API_KEY;
const SHOP_ID = process.env.PANCAKE_SHOP_ID;
const BASE_URL = process.env.PANCAKE_BASE_URL || "https://pos.pages.fm/api/v1";

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;

// Số trang / kích thước trang khi quét đơn hàng.
// 50 trang x 100 đơn/trang = 5000 đơn gần nhất.
// Lưu ý: hóa đơn hôm nay có thể gắn với đơn hàng được tạo từ
// trước đó vài ngày (đơn cũ nhưng hôm nay mới xuất hóa đơn) -
// nên ta vẫn cần quét khá rộng để không bỏ sót.
const SCAN_PAGE_SIZE = 100;
const SCAN_MAX_PAGES = 50;

const VN_TZ = "Asia/Ho_Chi_Minh";

app.use(express.static(path.join(__dirname, "public")));
app.use(express.json());

// ------------------------------------------------------------
// Helper: gọi API Pancake (có shop_id)
// ------------------------------------------------------------
async function pancakeFetch(endpointPath, extraParams = {}) {
  if (!API_KEY || !SHOP_ID) {
    throw new Error("Thiếu PANCAKE_API_KEY hoặc PANCAKE_SHOP_ID trong file .env");
  }
  const params = new URLSearchParams({ api_key: API_KEY, ...extraParams });
  const url = `${BASE_URL}/shops/${SHOP_ID}${endpointPath}?${params.toString()}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 20000); // 20 giây/request

  let res, text;
  try {
    res = await fetch(url, { signal: controller.signal });
    text = await res.text();
  } catch (e) {
    if (e.name === "AbortError") {
      throw new Error(`Pancake API không phản hồi sau 20 giây (endpoint: ${endpointPath}). Thử lại sau.`);
    }
    throw e;
  } finally {
    clearTimeout(timeoutId);
  }

  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Error(
      `Pancake trả về dữ liệu không phải JSON (có thể sai BASE_URL hoặc endpoint). Nội dung nhận được: ${text.slice(0, 300)}`
    );
  }

  if (!res.ok) {
    throw new Error(`Pancake API lỗi ${res.status}: ${json.message || JSON.stringify(json)}`);
  }
  return json;
}

// ------------------------------------------------------------
// Gọi API Pancake KHÔNG cần shop_id - dùng để lấy danh sách
// các shop/kho gắn với API key này.
// ------------------------------------------------------------
async function pancakeFetchNoShop(endpointPath, extraParams = {}) {
  if (!API_KEY) {
    throw new Error("Thiếu PANCAKE_API_KEY trong file .env");
  }
  const params = new URLSearchParams({ api_key: API_KEY, ...extraParams });
  const url = `${BASE_URL}${endpointPath}?${params.toString()}`;

  const res = await fetch(url);
  const text = await res.text();

  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Error(`Pancake trả về dữ liệu không phải JSON. Nội dung nhận được: ${text.slice(0, 300)}`);
  }
  if (!res.ok) {
    throw new Error(`Pancake API lỗi ${res.status}: ${json.message || JSON.stringify(json)}`);
  }
  return json;
}

// ------------------------------------------------------------
// Lấy danh sách shop/kho gắn với API key
// ------------------------------------------------------------
app.get("/api/shops", async (req, res) => {
  try {
    const data = await pancakeFetchNoShop("/shops");
    res.json({ success: true, shops: data.data || data.shops || data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ------------------------------------------------------------
// Test kết nối - xem thử 1 mẫu dữ liệu đơn hàng thật
// ------------------------------------------------------------
app.get("/api/test-connection", async (req, res) => {
  try {
    const data = await pancakeFetch("/orders", { page_size: 1 });
    res.json({ success: true, sample: data });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ------------------------------------------------------------
// So sánh 1 ngày (chuỗi ISO) có phải là HÔM NAY theo giờ Việt
// Nam hay không.
// ------------------------------------------------------------
function isTodayVN(dateStr) {
  if (!dateStr) return false;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return false;
  const todayKey = new Date().toLocaleDateString("en-CA", { timeZone: VN_TZ });
  const dKey = d.toLocaleDateString("en-CA", { timeZone: VN_TZ });
  return dKey === todayKey;
}

// ------------------------------------------------------------
// Lấy danh sách sản phẩm chi tiết trong 1 hóa đơn.
// ------------------------------------------------------------
function getInvoiceItems(einvoice) {
  if (!Array.isArray(einvoice.items)) return [];
  return einvoice.items.map((it) => {
    const info = it.variation_info || {};
    return {
      name: info.name || "(không rõ tên)",
      sku: it.item_code || null,
      quantity: Number(it.quantity ?? 0),
      unit_price: Number(info.unit_price ?? 0),
      total_with_tax: Number(info.item_total_amount_with_tax ?? 0),
      tax_rate: it.tax ?? info.tax_rate ?? 0,
    };
  });
}

// ------------------------------------------------------------
// Quét đơn hàng (tối đa SCAN_MAX_PAGES trang), lấy ra TẤT CẢ
// hóa đơn (mọi trạng thái) có ngày tạo (einvoice_date) là HÔM
// NAY, kèm chi tiết sản phẩm bên trong.
// ------------------------------------------------------------
async function scanTodayInvoices() {
  let page = 0;
  let allOrders = [];
  let keepGoing = true;

  while (keepGoing && page < SCAN_MAX_PAGES) {
    const data = await pancakeFetch("/orders", {
      page_size: SCAN_PAGE_SIZE,
      page_number: page,
    });
    const orders = data.data || [];
    allOrders = allOrders.concat(orders);
    keepGoing = orders.length === SCAN_PAGE_SIZE;
    page += 1;
  }

  const todayInvoices = [];
  for (const order of allOrders) {
    if (!Array.isArray(order.einvoices)) continue;
    for (const einvoice of order.einvoices) {
      if (!isTodayVN(einvoice.einvoice_date)) continue;
      todayInvoices.push({
        invoice_code: einvoice.display_id,
        order_code: order.system_id,
        customer_name: einvoice.full_name || order?.customer?.name || "(không rõ)",
        total: Number(einvoice.total_amount ?? 0),
        einvoice_date: einvoice.einvoice_date,
        issue_status: einvoice.issue_status, // "not_issued" = nháp, giá trị khác = đã xử lý
        items: getInvoiceItems(einvoice),
      });
    }
  }

  return { todayInvoices, scannedOrders: allOrders.length };
}

// ------------------------------------------------------------
// Xây báo cáo đầy đủ cho ngày hôm nay: tổng số, số nháp, số đã
// phát hành, và báo cáo gộp theo sản phẩm.
// ------------------------------------------------------------
function buildReport(todayInvoices, scannedOrders) {
  const draftInvoices = todayInvoices.filter((inv) => inv.issue_status === "not_issued");
  const issuedInvoices = todayInvoices.filter((inv) => inv.issue_status !== "not_issued");

  const totalValue = todayInvoices.reduce((s, inv) => s + inv.total, 0);

  // Gộp theo tên sản phẩm - tính trên TẤT CẢ hóa đơn hôm nay
  const productMap = new Map();
  for (const inv of todayInvoices) {
    for (const item of inv.items) {
      if (!productMap.has(item.name)) {
        productMap.set(item.name, {
          name: item.name,
          quantity: 0,
          revenue: 0,
          invoice_count: 0,
        });
      }
      const entry = productMap.get(item.name);
      entry.quantity += item.quantity;
      entry.revenue += item.total_with_tax;
      entry.invoice_count += 1;
    }
  }
  const productReport = Array.from(productMap.values()).sort((a, b) => b.revenue - a.revenue);

  return {
    success: true,
    summary: {
      total_today: todayInvoices.length,
      draft_today: draftInvoices.length,
      issued_today: issuedInvoices.length,
      total_value: totalValue,
    },
    product_report: productReport,
    scanned_orders: scannedOrders,
    last_updated: new Date().toISOString(),
  };
}

// ------------------------------------------------------------
// CACHE + TỰ LÀM MỚI NỀN (mỗi 15 phút) - chỉ để trang web mở
// lên là có sẵn dữ liệu, KHÔNG liên quan gì đến việc gửi Telegram.
// ------------------------------------------------------------
let cachedReport = null;
let isRefreshing = false;
let lastError = null;

const REFRESH_INTERVAL_MS = 15 * 60 * 1000; // 15 phút

async function refreshCache() {
  if (isRefreshing) return;
  isRefreshing = true;
  try {
    console.log("Đang quét dữ liệu Pancake (nền)...");
    const { todayInvoices, scannedOrders } = await scanTodayInvoices();
    cachedReport = buildReport(todayInvoices, scannedOrders);
    lastError = null;
    console.log(
      `Quét xong: ${cachedReport.summary.total_today} hóa đơn hôm nay (${cachedReport.summary.draft_today} nháp, ${cachedReport.summary.issued_today} đã phát hành), ${scannedOrders} đơn đã quét.`
    );
  } catch (err) {
    lastError = err.message;
    console.error("Lỗi khi quét dữ liệu nền:", err.message);
  } finally {
    isRefreshing = false;
  }
}

refreshCache();
setInterval(refreshCache, REFRESH_INTERVAL_MS);

// ------------------------------------------------------------
// Trả về dữ liệu đã có sẵn trong cache
// ------------------------------------------------------------
app.get("/api/draft-invoices", (req, res) => {
  if (cachedReport) {
    return res.json(cachedReport);
  }
  if (lastError) {
    return res.status(500).json({ success: false, error: lastError });
  }
  res.status(202).json({
    success: false,
    error: "Đang quét dữ liệu lần đầu, vui lòng đợi khoảng 30-90 giây rồi bấm Làm mới.",
  });
});

// ------------------------------------------------------------
// Bấm nút "Làm mới dữ liệu" để quét lại ngay lập tức
// ------------------------------------------------------------
app.post("/api/refresh", async (req, res) => {
  await refreshCache();
  if (cachedReport) {
    return res.json(cachedReport);
  }
  res.status(500).json({ success: false, error: lastError || "Không rõ lỗi" });
});

// ------------------------------------------------------------
// Tìm 1 đơn hàng cụ thể theo mã đơn (system_id)
// ------------------------------------------------------------
app.get("/api/find-order", async (req, res) => {
  const code = req.query.code;
  if (!code) {
    return res.status(400).json({ success: false, error: "Thiếu ?code=" });
  }
  try {
    let page = 0;
    let found = null;
    while (!found && page < SCAN_MAX_PAGES) {
      const data = await pancakeFetch("/orders", { page_size: 100, page_number: page });
      const orders = data.data || [];
      found = orders.find(
        (o) => String(o.system_id) === String(code) || String(o.id) === String(code)
      );
      if (orders.length < 100) break;
      page += 1;
    }
    if (!found) {
      return res.json({ success: false, error: "Không tìm thấy đơn với mã này trong phạm vi đã quét." });
    }
    res.json({ success: true, order: found });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============================================================
// TELEGRAM - CHỈ gửi khi bấm nút thủ công (không có lịch tự động)
// ============================================================

async function sendTelegramMessage(text) {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    console.error("Chưa cấu hình TELEGRAM_BOT_TOKEN hoặc TELEGRAM_CHAT_ID trong .env, bỏ qua gửi Telegram.");
    return;
  }
  const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: TELEGRAM_CHAT_ID,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }),
  });
  const json = await res.json();
  if (!json.ok) {
    console.error("Gửi Telegram thất bại:", json.description);
    throw new Error(json.description);
  } else {
    console.log("Đã gửi báo cáo Telegram thành công.");
  }
}

// Telegram giới hạn ~4096 ký tự/tin nhắn -> cắt thành nhiều tin nếu cần
function chunkText(text, maxLen = 3800) {
  const chunks = [];
  let current = "";
  for (const line of text.split("\n")) {
    if ((current + line + "\n").length > maxLen) {
      chunks.push(current);
      current = "";
    }
    current += line + "\n";
  }
  if (current) chunks.push(current);
  return chunks;
}

function buildTelegramReportText(report) {
  const now = new Date().toLocaleString("vi-VN", { timeZone: VN_TZ });
  let text = `📋 <b>Báo cáo Hóa đơn hôm nay</b>\n🕒 ${now}\n\n`;
  text += `Tổng số hóa đơn hôm nay: <b>${report.summary.total_today}</b>\n`;
  text += `— Chưa phát hành (nháp): <b>${report.summary.draft_today}</b>\n`;
  text += `— Đã phát hành: <b>${report.summary.issued_today}</b>\n`;
  text += `Tổng giá trị: <b>${report.summary.total_value.toLocaleString("vi-VN")}đ</b>\n`;
  text += `Số đơn hàng đã quét: ${report.scanned_orders}\n\n`;
  text += `📦 <b>Chi tiết theo sản phẩm (hôm nay):</b>\n`;

  if (report.product_report.length === 0) {
    text += "(Không có sản phẩm nào trong hóa đơn hôm nay)\n";
  } else {
    report.product_report.forEach((p, i) => {
      text += `${i + 1}. ${p.name} — SL: ${p.quantity} — ${p.revenue.toLocaleString("vi-VN")}đ (${p.invoice_count} hóa đơn)\n`;
    });
  }

  return text;
}

// ------------------------------------------------------------
// Gửi báo cáo qua Telegram - CHỈ được gọi khi người dùng bấm
// nút trên giao diện (endpoint bên dưới), không có lịch tự động.
// ------------------------------------------------------------
async function sendReportNow() {
  await refreshCache(); // đảm bảo dữ liệu mới nhất trước khi gửi
  if (!cachedReport) {
    await sendTelegramMessage("⚠️ Không thể gửi báo cáo: " + (lastError || "lỗi không rõ"));
    return;
  }
  const fullText = buildTelegramReportText(cachedReport);
  const chunks = chunkText(fullText);
  for (const chunk of chunks) {
    await sendTelegramMessage(chunk);
  }
}

// Endpoint bấm nút "Gửi Telegram ngay" trên giao diện
app.post("/api/send-telegram-now", async (req, res) => {
  try {
    await sendReportNow();
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Dashboard đang chạy tại http://localhost:${PORT}`);
});
