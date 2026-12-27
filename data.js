/* ==========================================================================
   TAJLINK HANDICRAFT — Seed Data & Store Configuration
   Handcrafted Agra Marble & Pietra Dura Decor · Est. 2019 (7+ Years)
   ========================================================================== */

window.TAJLINK_DEFAULT_SETTINGS = {
  businessName: "Tajlink Handicraft",
  tagline: "Handcrafted Agra Marble & Pietra Dura",
  ownerName: "Arif",
  phone: "+91 98370 42180",
  whatsapp: "919837042180",
  email: "arif@tajlinkhandicraft.in",
  supportEmail: "support@tajlinkhandicraft.in",
  address: "Tajganj Craft Enclave, Agra, Uttar Pradesh 282001, India",
  hours: "Mon – Sat · 9:30 AM – 7:30 PM IST",
  gstStatus: "GST Verified",
  gstNumber: "09AAACT0000A1Z5",
  yearsActive: 7,
  establishedYear: 2019,
  freeShippingThreshold: 1500,
  shippingFee: 120,
  usdRate: 84,
  ownerPin: "1234",
  promoCode: "TAJ10",
  promoDiscountPercent: 10,
  upiId: "tajlinkhandicraft@okaxis",
  upiQrImage: "",
  upiNote: "Scan with Google Pay, PhonePe, Paytm or BHIM UPI.",
  codEnabled: true,
  socials: {
    instagram: "https://instagram.com/tajlinkhandicraft",
    instagramHandle: "@tajlinkhandicraft",
    facebook: "https://facebook.com/tajlinkhandicraft",
    facebookHandle: "Tajlink Handicraft Agra",
    linkedin: "https://linkedin.com/company/tajlink-traders",
    linkedinHandle: "tajlink-traders",
    twitter: "https://x.com/tajlinkhandicraft",
    twitterHandle: "@tajlinkhandicraft",
    youtube: "https://youtube.com/@tajlinkhandicraft",
    youtubeHandle: "@tajlinkhandicraft"
  }
};

window.TAJLINK_CATEGORIES = [
  { id: "all", label: "All Creations" },
  { id: "decor", label: "Marble Decor" },
  { id: "tableware", label: "Tableware & Coasters" },
  { id: "lighting", label: "Lamps & Tea Lights" },
  { id: "statues", label: "Statues & Figurines" },
  { id: "barware", label: "Barware & Glass" },
  { id: "stonecraft", label: "Stone Crafts" }
];

window.TAJLINK_DEFAULT_PRODUCTS = [
  {
    id: "prod-table-watch",
    name: "Table Watch",
    subtitle: "Hand-Painted Marble Pedestal Clock",
    category: "decor",
    price: 450,
    mrp: 650,
    unit: "Piece",
    moq: 1,
    stock: 48,
    sku: "TLT-TW-001",
    badge: "Bestseller",
    featured: true,
    image: "assets/images/table-watch.jpg",
    description:
      "A signature Tajlink Handicraft creation from Agra. Turned from fine marble into a graceful column pedestal topped with an antique brass bezel and Roman numeral dial, hand-painted in crimson, emerald, and gold Mughal floral motifs with delicate jewel accents.",
    specs: {
      Material: "Solid Marble & Brass Bezel",
      Craft: "Hand-Painted Mughal Meenakari",
      Height: "Approx. 6 Inches",
      Movement: "Silent Quartz Analog",
      Origin: "Agra, Uttar Pradesh"
    }
  },
  {
    id: "prod-flower-vase",
    name: "Flower Base",
    subtitle: "Pietra Dura Floral Inlay Marble Vase",
    category: "decor",
    price: 2000,
    mrp: 2650,
    unit: "Piece",
    moq: 1,
    stock: 22,
    sku: "TLT-FV-002",
    badge: "Hand-Inlaid",
    featured: true,
    image: "assets/images/flower-vase.jpg",
    description:
      "Classic baluster silhouette carved from pure white Makrana marble and inlaid by master Agra artisans using semi-precious stones in the centuries-old Pietra Dura tradition. Vibrant coral blossoms, cobalt leaves, and trailing vines turn fresh stems or bare shelves into a statement.",
    specs: {
      Material: "White Makrana Marble & Semi-Precious Stones",
      Craft: "Traditional Agra Pietra Dura (Pachikari)",
      Height: "Approx. 9 Inches",
      Finish: "Mirror Hand-Polish",
      Origin: "Agra, Uttar Pradesh"
    }
  },
  {
    id: "prod-tea-coaster",
    name: "Marble Tea Coaster",
    subtitle: "Inlaid Coaster Set with Holder",
    category: "tableware",
    price: 600,
    mrp: 850,
    unit: "Piece",
    moq: 1,
    stock: 60,
    sku: "TLT-TC-003",
    badge: "Gift Favorite",
    featured: true,
    image: "assets/images/tea-coaster.svg",
    description:
      "Elevate tea rituals with cool, heat-resistant white marble coasters tucked inside a matching scalloped marble caddy. Each face is delicately inlaid with orange, crimson, and teal floral motifs for heirloom dining tables and corporate gifting.",
    specs: {
      Material: "White Indian Marble & Stone Inlay",
      Craft: "Pietra Dura Floral Pachikari",
      SetIncludes: "Coasters + Scalloped Marble Holder",
      Diameter: "3.5 Inches (Coasters)",
      Origin: "Agra, Uttar Pradesh"
    }
  },
  {
    id: "prod-fruit-bowl",
    name: "Marble Fruit Bowls",
    subtitle: "7-Inch Fluted Lotus Scalloped Bowl",
    category: "tableware",
    price: 900,
    mrp: 1299,
    unit: "Piece",
    moq: 1,
    stock: 35,
    sku: "TLT-FB-004",
    badge: "New Arrival",
    featured: true,
    image: "assets/images/fruit-bowl.jpg",
    description:
      "Hand-carved from a single block of crystalline white marble into a sweeping 7-inch scalloped lotus bowl. Smooth interior polish highlights natural veining—ideal as a dining centerpiece for seasonal fruits, potpourri, or festive dry fruits.",
    specs: {
      Material: "Solid Crystalline White Marble",
      Craft: "Hand-Fluted & Hand-Polished",
      Diameter: "7 Inches",
      Care: "Wipe with soft damp cloth",
      Origin: "Agra, Uttar Pradesh"
    }
  },
  {
    id: "prod-tealight-holder",
    name: "Marble Tea Light Holders",
    subtitle: "Carved Translucent Lotus Candle Holder",
    category: "lighting",
    price: 450,
    mrp: 699,
    unit: "Piece",
    moq: 1,
    stock: 84,
    sku: "TLT-TL-005",
    badge: "Trending",
    featured: true,
    image: "assets/images/tealight-holder.jpg",
    description:
      "Delicately shaped like a blooming lotus, each petal is thinned by hand so the marble glows with a warm amber radiance whenever a tealight is lit inside. Stunning solo on bedside tables or clustered for weddings and Diwali.",
    specs: {
      Material: "Translucent Carved White Marble",
      Craft: "Relief Petal Carving",
      Fit: "Standard Tealight & LED Votive",
      Height: "Approx. 3 Inches",
      Origin: "Agra, Uttar Pradesh"
    }
  },
  {
    id: "prod-marble-handwash",
    name: "Marble Handwash",
    subtitle: "Minimalist Marble Pump Soap Dispenser",
    category: "tableware",
    price: 500,
    mrp: 750,
    unit: "Bottle",
    moq: 1,
    stock: 42,
    sku: "TLT-HW-006",
    badge: "",
    featured: false,
    image: "assets/images/marble-handwash.svg",
    description:
      "Bring boutique-hotel calm to your vanity or kitchen sink. Turned from solid veined white marble with a weighty grounded base and paired with a corrosion-resistant brushed chrome stainless pump top.",
    specs: {
      Material: "Natural White Marble & SS304 Pump",
      Capacity: "Approx. 250 ml",
      Finish: "Satin Smooth Stone Polish",
      Unit: "Sold per Bottle",
      Origin: "Agra, Uttar Pradesh"
    }
  },
  {
    id: "prod-elephant",
    name: "Elephant",
    subtitle: "Intricate Jali Carved Marble Figurine",
    category: "statues",
    price: 500,
    mrp: 780,
    unit: "Piece",
    moq: 1,
    stock: 30,
    sku: "TLT-EL-007",
    badge: "Artisan Pick",
    featured: false,
    image: "assets/images/marble-elephant.svg",
    description:
      "An heirloom symbol of wisdom and good fortune, hand-carved by Agra stone sculptors featuring delicate pierced jali latticework across the back and finely etched floral adornment along the trunk and ears.",
    specs: {
      Material: "Solid White Marble",
      Craft: "Agra Pierced Jali Undercut Carving",
      Dimensions: "Approx. 4 Inches",
      Weight: "Heavy Solid Stone",
      Origin: "Agra, Uttar Pradesh"
    }
  },
  {
    id: "prod-god-statue",
    name: "Marble God Statue",
    subtitle: "Sculpted White Makrana Marble Murti",
    category: "statues",
    price: 3500,
    mrp: 4500,
    unit: "Piece",
    moq: 10,
    stock: 18,
    sku: "TLT-GS-008",
    badge: "Wholesale MOQ",
    featured: true,
    image: "assets/images/god-statue.svg",
    description:
      "Exquisitely carved devotional white marble statue (Krishna, Ganesh & custom deities available on order) seated on a sculpted lotus pedestal with fine garland and crown detailing. Listed with MOQ 10 for wholesale/temple orders—contact Arif for custom heights or single-piece quotes.",
    specs: {
      Material: "Pure White Makrana Marble",
      Craft: "Fine Hand Sculpture",
      Deities: "Krishna, Ganesh & Custom Made",
      MOQ: "10 Pieces (Wholesale Tier)",
      Origin: "Agra, Uttar Pradesh"
    }
  },
  {
    id: "prod-marble-glass",
    name: "Marble Glass",
    subtitle: "Tapered Veined Marble Tumbler",
    category: "barware",
    price: 250,
    mrp: 399,
    unit: "Piece",
    moq: 1,
    stock: 96,
    sku: "TLT-MG-009",
    badge: "",
    featured: false,
    image: "assets/images/marble-glass.jpg",
    description:
      "Naturally insulating and effortlessly refined, this hand-turned marble tumbler keeps drinks refreshingly cool—equally handsome as a minimalist makeup-brush holder, pen cup, or bathroom tumbler.",
    specs: {
      Material: "Natural Veined Indian Marble",
      Finish: "Food-Safe Sealed Smooth Polish",
      Capacity: "Approx. 200 ml",
      Unit: "Sold per Piece",
      Origin: "Agra, Uttar Pradesh"
    }
  },
  {
    id: "prod-onyx-shot",
    name: "Onyx Marbles Shot Glass",
    subtitle: "Banded Translucent Onyx Stemmed Goblet",
    category: "barware",
    price: 250,
    mrp: 420,
    unit: "Piece",
    moq: 1,
    stock: 72,
    sku: "TLT-OG-010",
    badge: "Limited Stone",
    featured: false,
    image: "assets/images/onyx-shot-glass.svg",
    description:
      "Each goblet showcases one-of-a-kind honey, ivory, and warm amber mineral bands carved from natural onyx marble. Precision-turned stem and velvety lip make it an unforgettable barware accent and festive gift.",
    specs: {
      Material: "Natural Banded Onyx Marble",
      Pattern: "Every piece uniquely veined",
      Height: "Approx. 4 Inches",
      Care: "Hand wash gently in cool water",
      Origin: "Agra, Uttar Pradesh"
    }
  },
  {
    id: "prod-candle-holder",
    name: "Candle Holder",
    subtitle: "Turned Marble Pillar Candle Holder Pair",
    category: "lighting",
    price: 750,
    mrp: 1099,
    unit: "Piece",
    moq: 1,
    stock: 28,
    sku: "TLT-CH-011",
    badge: "New",
    featured: false,
    image: "assets/images/candle-holder.svg",
    description:
      "Architectural turned white marble pillar holders accented with slim antique brass collars. Designed to anchor dining tables, fireplace mantels, and console vignettes with timeless warmth.",
    specs: {
      Material: "White Marble & Antique Brass Collar",
      Compatibility: "Pillar & Taper Candles",
      Finish: "Honed Satin Polish",
      Origin: "Agra, Uttar Pradesh"
    }
  },
  {
    id: "prod-stone-plate",
    name: "Taj Mahal Stone Craft Plate",
    subtitle: "Pietra Dura Semi-Precious Inlay Wall Plate",
    category: "stonecraft",
    price: 2450,
    mrp: 3200,
    unit: "Piece",
    moq: 1,
    stock: 15,
    sku: "TLT-SC-012",
    badge: "Collector Piece",
    featured: true,
    image: "assets/images/stone-craft-plate.svg",
    description:
      "Our flagship Agra souvenir elevated to museum decor. Dozens of hand-cut lapis, malachite, jasper, and carnelian pieces are seamlessly inlaid into a white Makrana marble disc depicting the Taj Mahal bordered by delicate Mughal blossoms.",
    specs: {
      Material: "Makrana Marble & Natural Gem Stones",
      Craft: "Authentic Agra Pietra Dura",
      Display: "Includes Brass Easel Stand",
      Diameter: "8 Inches",
      Origin: "Agra, Uttar Pradesh"
    }
  }
];

window.TAJLINK_DEFAULT_REVIEWS = [
  {
    id: "rev-1",
    productId: "prod-flower-vase",
    author: "Ananya Verma",
    location: "New Delhi",
    rating: 5,
    title: "Exact Pietra Dura craftsmanship from Agra!",
    comment:
      "I ordered the inlaid Flower Base for our living room console and it exceeded every expectation. The stone floral work sparkles gently under warm lamps and packaging was triple-layered with zero scratches.",
    date: "2026-11-18",
    verified: true,
    reply: "Thank you so much Ananya ji! Warm regards from Arif & our Agra workshop."
  },
  {
    id: "rev-2",
    productId: "prod-table-watch",
    author: "Rajesh Malhotra",
    location: "Jaipur",
    rating: 5,
    title: "Ordered 25 pieces for corporate Diwali gifting",
    comment:
      "The hand-painted Table Watch is a conversation starter on every desk. Colors are vibrant and the antique brass dial keeps accurate time. Timely dispatch from Tajlink Handicraft.",
    date: "2026-10-29",
    verified: true,
    reply: ""
  },
  {
    id: "rev-3",
    productId: "prod-tealight-holder",
    author: "Meera Nair",
    location: "Bengaluru",
    rating: 5,
    title: "Magical warm glow at night",
    comment:
      "Bought four lotus marble tea light holders. Light shines softly right through the carved petals—truly calming ambience. Already coming back for the fluted fruit bowl.",
    date: "2026-12-02",
    verified: true,
    reply: ""
  },
  {
    id: "rev-4",
    productId: "prod-tea-coaster",
    author: "Sameer Khan",
    location: "Lucknow",
    rating: 4,
    title: "Sturdy and genuinely inlaid",
    comment:
      "Beautiful coasters with proper weight and smooth finish. Slight natural marble grain variation makes each coaster feel genuinely handmade rather than printed.",
    date: "2026-11-05",
    verified: true,
    reply: "Natural mineral veining is the hallmark of genuine marble—glad you love them!"
  },
  {
    id: "rev-5",
    productId: "prod-stone-plate",
    author: "Priya Deshmukh",
    location: "Mumbai",
    rating: 5,
    title: "Centerpiece worthy of a boutique gallery",
    comment:
      "Gifted the Taj Mahal inlay plate to friends moving abroad. Even the brass stand feels substantial. Arif personally shared dispatch photos on WhatsApp.",
    date: "2026-12-10",
    verified: true,
    reply: ""
  },
  {
    id: "rev-6",
    productId: "prod-fruit-bowl",
    author: "Vikram Singhania",
    location: "Chandigarh",
    rating: 5,
    title: "Heavy, glossy, sculpted to perfection",
    comment:
      "7-inch bowl looks even more luxurious on our dining table than in photos. Zero sharp edges and arrived safely inside thick thermocol foam.",
    date: "2026-11-24",
    verified: true,
    reply: ""
  }
];

window.TAJLINK_DEFAULT_ORDERS = [
  {
    id: "TLT-260418",
    date: "2026-12-15T11:30:00",
    customer: {
      name: "Kavita Sharma",
      phone: "+91 98110 22345",
      email: "kavita.sharma@example.com"
    },
    address: {
      line1: "42, Shivalik Enclave, Sector 14",
      area: "Near Heritage Park",
      city: "Gurugram",
      state: "Haryana",
      pincode: "122001",
      type: "Home",
      notes: "Please call before delivery"
    },
    paymentMethod: "UPI / QR Instant",
    paymentStatus: "Paid",
    status: "Packed",
    courier: "BlueDart Express",
    trackingNumber: "BD784512390IN",
    items: [
      { id: "prod-flower-vase", name: "Flower Base", price: 2000, qty: 1, image: "assets/images/flower-vase.jpg" },
      { id: "prod-tealight-holder", name: "Marble Tea Light Holders", price: 450, qty: 2, image: "assets/images/tealight-holder.jpg" }
    ],
    subtotal: 2900,
    discount: 0,
    shipping: 0,
    total: 2900
  }
];

window.TAJLINK_DEFAULT_TICKETS = [
  {
    id: "FBK-1042",
    type: "feedback",
    name: "Neha Agarwal",
    email: "neha@example.com",
    phone: "+91 99200 11884",
    rating: 5,
    subject: "Packaging & finish praise",
    message: "Impressed with the safe foam packing for delicate marble tealight holders. Smooth buying experience.",
    orderId: "",
    status: "Resolved",
    date: "2026-12-12"
  }
];

window.TAJLINK_FAQS = [
  {
    q: "How does Tajlink Handicraft safely ship fragile marble products across India?",
    a: "Every marble piece is wrapped in multi-layer bubble wrap, placed inside custom high-density thermocol cushioning, and double-boxed in corrugated export-grade cartons. In the rare event of transit damage, share an unboxing video within 48 hours and we arrange a free replacement."
  },
  {
    q: "Are your Pietra Dura floral designs printed or real stone inlay?",
    a: "Every inlaid item—including our Flower Base, Tea Coaster Set, and Taj Mahal Plate—uses authentic Agra Pietra Dura (Pachikari). Semi-precious stones like carnelian, malachite, jasper, and lapis lazuli are hand-cut and embedded flush inside carved marble cavities."
  },
  {
    q: "Can I order bulk or wholesale quantities (like Marble God Statues or corporate gifts)?",
    a: "Yes! Tajlink Handicraft is a GST-verified Agra manufacturer serving both individual shoppers and wholesale buyers. Use the 'Request Custom Quote' tab in our Support Hub or contact Arif directly for bulk tier pricing, custom sizing, and gift box branding."
  },
  {
    q: "How do I edit product prices or list new products as the store owner?",
    a: "Click 'Owner Studio' in the top navigation bar (demo PIN: 1234). From there you can edit any product price inline in one click, add brand-new products with image uploads or URLs, update stock & MOQ, view customer orders with shipping addresses, and manage reviews and complaints."
  },
  {
    q: "How long does delivery take and is Cash on Delivery available?",
    a: "Orders dispatch from our Agra workshop within 1–2 business days. Standard delivery takes 3–6 business days across India. We support Cash on Delivery (COD), UPI / QR instant payment, and bank/card transfers. Shipping is free on orders above ₹1,500."
  },
  {
    q: "How should I care for and clean marble home decor and tableware?",
    a: "Wipe gently with a soft damp microfiber cloth and mild soap if needed. Avoid harsh acidic or abrasive cleaners (such as lemon juice or vinegar) so the natural stone polish stays luminous for decades."
  }
];

window.INDIAN_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh",
  "Delhi (NCT)", "Goa", "Gujarat", "Haryana", "Himachal Pradesh",
  "Jammu & Kashmir", "Jharkhand", "Karnataka", "Kerala", "Ladakh",
  "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram",
  "Nagaland", "Odisha", "Puducherry", "Punjab", "Rajasthan", "Sikkim",
  "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand",
  "West Bengal"
];
