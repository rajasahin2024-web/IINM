from sqlalchemy import Column, Integer, String, Text, DateTime, Date, ForeignKey, Boolean, Float, Table, Index, text, JSON
from sqlalchemy.sql import func
from sqlalchemy.orm import relationship, backref
from database import Base

course_subjects = Table(
    'course_subjects', Base.metadata,
    Column('course_id', Integer, ForeignKey('courses.id', ondelete="CASCADE"), primary_key=True),
    Column('subject_id', Integer, ForeignKey('subjects.id', ondelete="CASCADE"), primary_key=True)
)

course_chapters = Table(
    'course_chapters', Base.metadata,
    Column('course_id', Integer, ForeignKey('courses.id', ondelete="CASCADE"), primary_key=True),
    Column('chapter_id', Integer, ForeignKey('chapters.id', ondelete="CASCADE"), primary_key=True)
)

course_instructors = Table(
    'course_instructors', Base.metadata,
    Column('course_id', Integer, ForeignKey('courses.id', ondelete="CASCADE"), primary_key=True),
    Column('instructor_id', Integer, ForeignKey('instructors.id', ondelete="CASCADE"), primary_key=True)
)


topic_materials = Table(
    'topic_materials', Base.metadata,
    Column('topic_id', Integer, ForeignKey('chapters.id', ondelete="CASCADE"), primary_key=True),
    Column('material_id', Integer, ForeignKey('course_materials.id', ondelete="CASCADE"), primary_key=True),
    Column('order_position', Integer, default=0, server_default=text('0')),
)

class AdminUser(Base):
    __tablename__ = "admins"
    id            = Column(Integer, primary_key=True, index=True)
    email         = Column(String(255), unique=True, index=True)
    password_hash = Column(String(255))
    devices       = relationship("DeviceSession", back_populates="admin")

class DeviceAdminUser(Base):
    __tablename__ = "device_admins"
    id            = Column(Integer, primary_key=True, index=True)
    email         = Column(String(255), unique=True, index=True)
    password_hash = Column(String(255))

class DeviceSession(Base):
    __tablename__ = "device_sessions"
    id               = Column(Integer, primary_key=True, index=True)
    admin_id         = Column(Integer, ForeignKey("admins.id"), nullable=True)
    device_token     = Column(String(255), unique=True, index=True)

    # Who is requesting
    requester_name   = Column(String(150), nullable=True)
    requester_email  = Column(String(255), nullable=True)
    requester_phone  = Column(String(50), nullable=True)
    purpose          = Column(Text, nullable=True)

    # Device info
    device_name      = Column(String(255), nullable=True)   # user-provided label e.g. "Windows PC"
    device_model     = Column(String(255), nullable=True)   # auto-detected OS/Browser string

    # Location
    lat              = Column(Float, nullable=True)
    lng              = Column(Float, nullable=True)
    location         = Column(Text, nullable=True)          # reverse-geocoded address
    ip_address       = Column(String(50), nullable=True)

    # Status — only one of approved/rejected can be True
    is_approved      = Column(Boolean, default=False)
    is_rejected      = Column(Boolean, default=False)

    created_at       = Column(DateTime(timezone=True), server_default=func.now())
    updated_at       = Column(DateTime(timezone=True), onupdate=func.now())

    admin            = relationship("AdminUser", back_populates="devices")

# ──────────────────────────────────────────────────
# LMS Taxonomy Models
# ──────────────────────────────────────────────────

class Category(Base):
    __tablename__ = "categories"
    id            = Column(Integer, primary_key=True, index=True)
    name          = Column(String(255), unique=True, index=True)
    icon_url      = Column(Text, nullable=True)
    banner_url    = Column(Text, nullable=True)
    is_active     = Column(Boolean, default=True)
    desktop_banner_ratio = Column(String(50), nullable=True)
    mobile_banner_ratio  = Column(String(50), nullable=True)
    created_at    = Column(DateTime(timezone=True), server_default=func.now())
    updated_at    = Column(DateTime(timezone=True), onupdate=func.now())
    
    subcategories = relationship("SubCategory", back_populates="category", cascade="all, delete-orphan")

class SubCategory(Base):
    __tablename__ = "subcategories"
    id            = Column(Integer, primary_key=True, index=True)
    name          = Column(String(255), index=True)
    category_id   = Column(Integer, ForeignKey("categories.id"))
    icon_url      = Column(Text, nullable=True)
    banner_url    = Column(Text, nullable=True)
    is_active     = Column(Boolean, default=True)
    created_at    = Column(DateTime(timezone=True), server_default=func.now())
    updated_at    = Column(DateTime(timezone=True), onupdate=func.now())
    
    category      = relationship("Category", back_populates="subcategories")
    subjects      = relationship("Subject", back_populates="subcategory", cascade="all, delete-orphan")

class Subject(Base):
    __tablename__ = "subjects"
    id               = Column(Integer, primary_key=True, index=True)
    name             = Column(String(255), index=True)
    subcategory_id   = Column(Integer, ForeignKey("subcategories.id"), nullable=False)
    description      = Column(Text, nullable=True)
    thumbnail_url    = Column(Text, nullable=True)
    price            = Column(Float, default=0.0)
    discounted_price = Column(Float, nullable=True)
    price_usd        = Column(Float, nullable=True)
    discounted_price_usd = Column(Float, nullable=True)
    validity_days    = Column(Integer, default=365)
    is_active        = Column(Boolean, default=True)
    is_purchasable   = Column(Boolean, default=True)
    display_order    = Column(Integer, default=0)
    created_at       = Column(DateTime(timezone=True), server_default=func.now())
    updated_at       = Column(DateTime(timezone=True), onupdate=func.now())
    
    subcategory      = relationship("SubCategory", back_populates="subjects")
    courses          = relationship("Course", secondary=course_subjects, back_populates="subjects")
    chapters         = relationship("Chapter", back_populates="subject", cascade="all, delete-orphan")

class Course(Base):
    __tablename__ = "courses"
    id               = Column(Integer, primary_key=True, index=True)
    title            = Column(String(255), index=True)
    description      = Column(Text, nullable=True)
    
    # ── Timeline & Validity
    start_date       = Column(DateTime(timezone=True), nullable=True)
    end_date         = Column(DateTime(timezone=True), nullable=True)
    validity_days    = Column(Integer, nullable=True) # Lifetime access if null
    
    # ── Pricing & Sales
    price            = Column(Float, nullable=True)
    discount_price   = Column(Float, nullable=True)
    price_usd        = Column(Float, nullable=True)
    discount_price_usd = Column(Float, nullable=True)
    is_free          = Column(Boolean, default=False)
    currency         = Column(String(10), default="INR")
    
    # ── Slug
    slug             = Column(String(255), unique=True, index=True, nullable=True)


    # ── Minimum Payment Requirement
    min_payment_type  = Column(String(20), nullable=True)   # 'percentage' | 'amount' | None
    min_payment_value = Column(Float, nullable=True)         # e.g. 30 (%) or 500 (fixed amount)

    # ── Full Payment Discount (shown on slot booking with countdown)
    full_payment_discount_type       = Column(String(20), nullable=True)   # 'percentage' | 'amount' | None
    full_payment_discount_value      = Column(Float, nullable=True)         # e.g. 10 (%) or 500 (₹)
    full_payment_discount_valid_till = Column(DateTime(timezone=True), nullable=True)  # deadline
    
    # ── Media & Assets
    thumbnail_url    = Column(Text, nullable=True)
    promo_video_url  = Column(Text, nullable=True)
    
    # ── Status & Visibility
    status           = Column(String(50), default="DRAFT") # DRAFT | PUBLISHED | ARCHIVED
    is_featured      = Column(Boolean, default=False)
    show_on_homepage = Column(Boolean, default=False)
    show_instructor_publicly = Column(Boolean, default=True)
    is_new           = Column(Boolean, default=False)  # Admin-controlled "NEW" badge
    
    # ── Additional Metadata
    instructor_name  = Column(String(255), nullable=True)
    skill_level      = Column(String(50), nullable=True) # Beginner | Intermediate | Advanced
    prerequisites    = Column(Text, nullable=True)
    what_you_will_learn = Column(Text, nullable=True) # Stored as newline-separated text
    target_audience  = Column(Text, nullable=True)
    upload_syllabus  = Column(Text, nullable=True)
    has_certificate  = Column(Boolean, default=False)
    certificate_image_url = Column(Text, nullable=True)

    # ── Course Type & Mock Test (IIN-152)
    course_type          = Column(String(20), nullable=False, default="live_batch", server_default="live_batch")  # live_batch | ebook | ebook_video | micro
    mock_test_exam_id    = Column(Integer, ForeignKey("exams.id", ondelete="SET NULL"), nullable=True)             # exam template used as this course's mock test
    mock_test_price      = Column(Float, nullable=True)                                                          # NULL/<=0 → free mock test
    ebook_batch_capacity = Column(Integer, nullable=True)                                                        # capacity for auto-created eBook batches

    # ── SEO Metadata
    seo_title        = Column(String(255), nullable=True)
    seo_description  = Column(Text, nullable=True)
    seo_keywords     = Column(Text, nullable=True)

    created_at       = Column(DateTime(timezone=True), server_default=func.now())
    updated_at       = Column(DateTime(timezone=True), onupdate=func.now())
    
    subjects         = relationship("Subject", secondary=course_subjects, back_populates="courses")
    chapters         = relationship("Chapter", secondary=course_chapters, back_populates="courses")
    instructors      = relationship("Instructor", secondary=course_instructors, back_populates="courses")
    extended_content = relationship("CourseExtendedContent", back_populates="course", uselist=False, cascade="all, delete-orphan")

class Chapter(Base):
    __tablename__ = "chapters"
    id               = Column(Integer, primary_key=True, index=True)
    title            = Column(String(255))
    content          = Column(Text, nullable=True)
    subject_id       = Column(Integer, ForeignKey("subjects.id", ondelete="CASCADE"))
    order_position   = Column(Integer, default=0)
    is_active        = Column(Boolean, default=True)
    created_at       = Column(DateTime(timezone=True), server_default=func.now())
    updated_at       = Column(DateTime(timezone=True), onupdate=func.now())
    
    subject          = relationship("Subject", back_populates="chapters")
    courses          = relationship("Course", secondary=course_chapters, back_populates="chapters")
    materials        = relationship(
        "CourseMaterial",
        secondary=topic_materials,
        back_populates="chapters",
        order_by=topic_materials.c.order_position.asc(),
    )

class CourseMaterial(Base):
    __tablename__ = "course_materials"
    id           = Column(Integer, primary_key=True, index=True)
    title        = Column(String(255))
    description  = Column(Text, nullable=True)
    tags         = Column(Text, nullable=True)
    file_type    = Column(String(50))          # video | pdf | image | document | youtube
    source_type  = Column(String(30), nullable=True, default="upload", server_default="upload")  # upload | youtube | google_drive
    lesson_coverage = Column(Text, nullable=True)  # topics / lessons taught in this material
    file_url     = Column(Text, nullable=True)  # uploaded file URL or external Drive link
    hls_url      = Column(Text, nullable=True)  # HLS master playlist URL (adaptive bitrate)
    hls_status   = Column(String(20), nullable=True)  # pending | processing | ready | failed
    hls_error    = Column(Text, nullable=True)  # last transcode error summary
    youtube_url  = Column(Text, nullable=True)  # YouTube video link
    thumbnail_url = Column(Text, nullable=True)  # custom thumbnail for videos
    file_size    = Column(Integer, nullable=True)  # bytes
    order_position = Column(Integer, default=0)  # for drag-and-drop ordering

    # ── eBook fields (file_type='ebook') — PRIVATE delivery.
    # file_url stays NULL for eBooks; bytes are served only via the
    # authenticated reader API (/api/student/ebooks/{id}/file).
    ebook_file_key   = Column(String(500), nullable=True)  # private object key (R2 key or local/... path)
    ebook_cover_url  = Column(Text, nullable=True)         # public cover image URL
    ebook_toc        = Column(JSON, nullable=True)         # [{"title": "...", "page": 1}, ...]
    ebook_page_count = Column(Integer, nullable=True)

    created_at   = Column(DateTime(timezone=True), server_default=func.now())
    updated_at   = Column(DateTime(timezone=True), onupdate=func.now())
    
    chapters     = relationship("Chapter", secondary=topic_materials, back_populates="materials")
    supporting_documents = relationship(
        "CourseMaterialDocument",
        back_populates="material",
        cascade="all, delete-orphan",
        order_by="CourseMaterialDocument.order_position.asc(), CourseMaterialDocument.id.asc()",
    )

    @property
    def has_ebook_file(self) -> bool:
        return bool(self.ebook_file_key)


class CourseMaterialDocument(Base):
    """Downloadable supporting file or external document attached to a material."""
    __tablename__ = "course_material_documents"

    id             = Column(Integer, primary_key=True, index=True)
    material_id    = Column(Integer, ForeignKey("course_materials.id"), nullable=False, index=True)
    title          = Column(String(255), nullable=False)
    description    = Column(Text, nullable=True)
    file_type      = Column(String(50), nullable=False, default="document", server_default="document")
    source_type    = Column(String(30), nullable=False, default="upload", server_default="upload")  # upload | google_drive | external
    file_url       = Column(Text, nullable=True)   # public object URL or external link
    file_key       = Column(String(500), nullable=True)  # R2/local object key for managed uploads
    mime_type      = Column(String(150), nullable=True)
    file_size      = Column(Integer, nullable=True)
    order_position = Column(Integer, default=0, server_default="0")
    created_at     = Column(DateTime(timezone=True), server_default=func.now())
    updated_at     = Column(DateTime(timezone=True), onupdate=func.now())

    material       = relationship("CourseMaterial", back_populates="supporting_documents")


class ChapterLiveClass(Base):
    __tablename__ = "chapter_live_classes"
    id             = Column(Integer, primary_key=True, index=True)
    chapter_id     = Column(Integer, ForeignKey("chapters.id", ondelete="CASCADE"), nullable=False)
    title          = Column(String(255), nullable=False)
    meeting_url    = Column(Text, nullable=False)
    scheduled_at   = Column(DateTime(timezone=True), nullable=True)
    created_at     = Column(DateTime(timezone=True), server_default=func.now())

    chapter        = relationship("Chapter", backref="live_classes")


# ──────────────────────────────────────────────────
# Question Bank Models
# ──────────────────────────────────────────────────

class ComprehensionPassage(Base):
    __tablename__ = "comprehension_passages"
    id            = Column(Integer, primary_key=True, index=True)
    code          = Column(String(50), unique=True, index=True)
    title         = Column(String(255))
    body_html     = Column(Text)
    is_active     = Column(Boolean, default=True)
    created_at    = Column(DateTime(timezone=True), server_default=func.now())
    updated_at    = Column(DateTime(timezone=True), onupdate=func.now())

class Topic(Base):
    __tablename__ = "topics"
    id          = Column(Integer, primary_key=True, index=True)
    name        = Column(String(255), unique=True, index=True)
    description = Column(Text, nullable=True)
    is_active   = Column(Boolean, default=True)
    created_at  = Column(DateTime(timezone=True), server_default=func.now())
    updated_at  = Column(DateTime(timezone=True), onupdate=func.now())
    tags        = relationship("Tag", back_populates="topic", cascade="all, delete-orphan")

class Tag(Base):
    __tablename__ = "tags"
    id         = Column(Integer, primary_key=True, index=True)
    name       = Column(String(255), index=True)
    topic_id   = Column(Integer, ForeignKey("topics.id"))
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    topic      = relationship("Topic", back_populates="tags")

class DifficultyLevel(Base):
    __tablename__ = "difficulty_levels"
    id          = Column(Integer, primary_key=True, index=True)
    label       = Column(String(100))         # "Easy"
    code        = Column(String(50), unique=True, index=True)  # "easy"
    color       = Column(String(20))          # "#22c55e"
    order_index = Column(Integer, default=0)
    is_active   = Column(Boolean, default=True)
    created_at  = Column(DateTime(timezone=True), server_default=func.now())
    updated_at  = Column(DateTime(timezone=True), onupdate=func.now())

class QuestionType(Base):
    __tablename__ = "question_types"
    id                = Column(Integer, primary_key=True, index=True)
    code              = Column(String(10), unique=True, index=True)   # e.g. MSA
    name              = Column(String(255))                           # e.g. Multiple Choice Single Answer
    short_description = Column(Text, nullable=True)
    is_active         = Column(Boolean, default=True)
    created_at        = Column(DateTime(timezone=True), server_default=func.now())
    updated_at        = Column(DateTime(timezone=True), onupdate=func.now())
    questions         = relationship("Question", back_populates="question_type")


# ──────────────────────────────────────────────────
# Question Bank — Question + Options
# ──────────────────────────────────────────────────

class Question(Base):
    __tablename__ = "questions"
    id                = Column(Integer, primary_key=True, index=True)
    code              = Column(String(30), unique=True, index=True)   # e.g. que_ABC12345
    question_type_id  = Column(Integer, ForeignKey("question_types.id"))
    question_type_code= Column(String(10))                            # e.g. MSA (denormalised for speed)
    category_id       = Column(Integer, ForeignKey("categories.id"), nullable=True)
    subcategory_id    = Column(Integer, ForeignKey("subcategories.id"), nullable=True)
    tags              = Column(Text, nullable=True)                   # comma-separated
    question_html     = Column(Text)
    topic             = Column(String(255), nullable=True)
    difficulty_level  = Column(String(50), nullable=True, default="medium")  # very_easy|easy|medium|hard|very_hard
    default_marks     = Column(Float, nullable=True, default=1.0)
    default_time_to_solve = Column(Integer, nullable=True, default=60)  # seconds
    
    # Solution tab fields
    solution_html     = Column(Text, nullable=True)
    enable_solution_video = Column(Boolean, default=False)
    video_type        = Column(String(50), nullable=True)  # 'mp4', 'youtube', 'vimeo'
    video_link        = Column(Text, nullable=True)
    hint_html         = Column(Text, nullable=True)
    
    # Attachment tab fields
    enable_attachment = Column(Boolean, default=False)
    attachment_type   = Column(String(50), nullable=True) # comprehension, audio, video
    attachment_comprehension_id = Column(Integer, nullable=True)
    attachment_audio_type = Column(String(50), nullable=True)
    attachment_audio_link = Column(Text, nullable=True)
    attachment_video_type = Column(String(50), nullable=True)
    attachment_video_link = Column(Text, nullable=True)

    is_active         = Column(Boolean, default=True)
    created_at        = Column(DateTime(timezone=True), server_default=func.now())
    updated_at        = Column(DateTime(timezone=True), onupdate=func.now())

    question_type     = relationship("QuestionType", back_populates="questions")
    category          = relationship("Category")
    subcategory       = relationship("SubCategory")
    options           = relationship("QuestionOption", back_populates="question",
                                    cascade="all, delete-orphan", order_by="QuestionOption.order_index")


class QuestionOption(Base):
    __tablename__ = "question_options"
    id            = Column(Integer, primary_key=True, index=True)
    question_id   = Column(Integer, ForeignKey("questions.id"))
    content_html  = Column(Text)
    is_correct    = Column(Boolean, default=False)
    order_index   = Column(Integer, default=0)
    created_at    = Column(DateTime(timezone=True), server_default=func.now())

    question      = relationship("Question", back_populates="options")


# ──────────────────────────────────────────────────
# Settings Models
# ──────────────────────────────────────────────────

class EmailSettings(Base):
    __tablename__ = "email_settings"
    id            = Column(Integer, primary_key=True, index=True)
    smtp_host     = Column(String(255), nullable=True)
    smtp_port     = Column(Integer, nullable=True)
    smtp_user     = Column(String(255), nullable=True)
    smtp_password = Column(String(255), nullable=True)
    from_email    = Column(String(255), nullable=True)
    from_name     = Column(String(255), nullable=True)
    use_tls       = Column(Boolean, default=True)
    created_at    = Column(DateTime(timezone=True), server_default=func.now())
    updated_at    = Column(DateTime(timezone=True), onupdate=func.now())

class SiteSettings(Base):
    __tablename__ = "site_settings"
    id              = Column(Integer, primary_key=True, index=True)
    # General Site Identity
    site_name       = Column(String(255), nullable=True)
    logo_url        = Column(Text, nullable=True)
    dark_logo_url   = Column(Text, nullable=True)
    favicon_url     = Column(Text, nullable=True)
    meta_description = Column(Text, nullable=True)
    # Homepage Banners — stored as JSON array of {url, order}
    banner_images   = Column(Text, nullable=True)
    # Promo video YouTube URL for homepage
    promo_video_url = Column(Text, nullable=True)
    # Analytics & SEO
    analytics_id        = Column(String(255), nullable=True)
    bing_webmaster_id   = Column(String(255), nullable=True)
    # Notification bar
    notification_bar_text = Column(Text, nullable=True)
    notification_bar_items = Column(Text, nullable=True)  # JSON array of {text, icon_url}
    # Ticker animation/color settings
    ticker_speed = Column(Integer, nullable=True)  # marquee speed in seconds (e.g. 30)
    ticker_animation_type = Column(String(50), nullable=True)  # scroll, fade, slide
    ticker_bg_color = Column(String(20), nullable=True)
    ticker_text_color = Column(String(20), nullable=True)
    ticker_label_bg_color = Column(String(20), nullable=True)
    ticker_label_text_color = Column(String(20), nullable=True)
    # Maintenance mode
    maintenance_mode      = Column(Boolean, default=False)
    maintenance_title     = Column(String(255), nullable=True)
    maintenance_message   = Column(Text, nullable=True)
    maintenance_video_url = Column(Text, nullable=True)
    maintenance_bg_image_url = Column(Text, nullable=True)
    # Founder signature for receipts
    founder_name           = Column(String(255), nullable=True)
    founder_designation    = Column(String(255), nullable=True)
    founder_signature_url  = Column(Text, nullable=True)
    created_at      = Column(DateTime(timezone=True), server_default=func.now())
    updated_at      = Column(DateTime(timezone=True), onupdate=func.now())

    # ── SEO / AEO global settings (additive) ──
    og_image_url             = Column(Text, nullable=True)
    twitter_handle           = Column(String(255), nullable=True)
    canonical_base_url       = Column(String(255), nullable=True)   # e.g. https://iinmedu.com
    google_site_verification = Column(String(255), nullable=True)
    default_robots_index     = Column(Boolean, default=True)
    organization_schema      = Column(Text, nullable=True)          # JSON: Organization schema.org
    llms_txt                 = Column(Text, nullable=True)           # manual override of llms.txt
    llms_full_enabled        = Column(Boolean, default=True)
    ai_bot_allow             = Column(Text, nullable=True)           # JSON: {GPTBot:true, ClaudeBot:true, ...}
    gsc_refresh_token        = Column(Text, nullable=True)           # Google Search Console OAuth refresh token

    # ── Organization identity (structured; feeds Organization schema + public entity output) ──
    org_legal_name           = Column(String(255), nullable=True)
    org_alternate_name       = Column(String(255), nullable=True)
    org_type                 = Column(String(100), nullable=True)    # e.g. EducationalOrganization | Organization
    org_phone                = Column(String(50), nullable=True)
    org_email                = Column(String(255), nullable=True)
    org_address_line1        = Column(String(255), nullable=True)
    org_address_line2        = Column(String(255), nullable=True)
    org_city                 = Column(String(100), nullable=True)
    org_state                = Column(String(100), nullable=True)
    org_country              = Column(String(100), nullable=True)
    org_postal_code          = Column(String(20), nullable=True)
    org_latitude             = Column(Float, nullable=True)
    org_longitude            = Column(Float, nullable=True)
    org_same_as              = Column(Text, nullable=True)           # JSON array of profile/social URLs
    org_founder_name         = Column(String(255), nullable=True)
    org_founding_date        = Column(String(20), nullable=True)     # ISO date string
    org_accreditation        = Column(Text, nullable=True)           # verified accreditation/recognition notes


class PaymentSettings(Base):
    __tablename__ = "payment_settings"
    id                  = Column(Integer, primary_key=True, index=True)
    razorpay_key_id     = Column(String(255), nullable=True)
    razorpay_key_secret = Column(String(255), nullable=True)
    is_test_mode        = Column(Boolean, default=True)
    currency            = Column(String(10), default="INR")
    # Separate test & live keys (used based on is_test_mode flag)
    razorpay_test_key_id     = Column(String(255), nullable=True)
    razorpay_test_key_secret = Column(String(255), nullable=True)
    razorpay_live_key_id     = Column(String(255), nullable=True)
    razorpay_live_key_secret = Column(String(255), nullable=True)

    # UPI / QR Direct Payment
    upi_enabled           = Column(Boolean, default=False)
    upi_qr_url            = Column(String(500), nullable=True)
    upi_id                = Column(String(255), nullable=True)
    upi_payee_name        = Column(String(255), nullable=True)

    created_at          = Column(DateTime(timezone=True), server_default=func.now())
    updated_at          = Column(DateTime(timezone=True), onupdate=func.now())

class R2Settings(Base):
    __tablename__ = "r2_settings"
    id                = Column(Integer, primary_key=True, index=True)
    account_id        = Column(String(255), nullable=True)
    access_key_id     = Column(String(255), nullable=True)
    secret_access_key = Column(String(255), nullable=True)
    bucket_name       = Column(String(255), nullable=True)
    public_url        = Column(String(255), nullable=True)
    is_active         = Column(Boolean, default=True)
    hls_enabled       = Column(Boolean, default=False)
    hls_qualities     = Column(String(255), nullable=True)
    created_at        = Column(DateTime(timezone=True), server_default=func.now())
    updated_at        = Column(DateTime(timezone=True), onupdate=func.now())

class AISettings(Base):
    __tablename__ = "ai_settings"
    id                = Column(Integer, primary_key=True, index=True)
    gemini_api_key    = Column(String(255), nullable=True)
    selected_model    = Column(String(255), nullable=True)
    # OpenRouter fields
    openrouter_api_key    = Column(String(500), nullable=True)
    model_exam_text       = Column(String(255), nullable=True)
    model_image_reply     = Column(String(255), nullable=True)
    model_video_reply     = Column(String(255), nullable=True)
    model_file_read       = Column(String(255), nullable=True)
    model_general_text    = Column(String(255), nullable=True)
    model_thinking        = Column(String(255), nullable=True)
    model_live_doubt      = Column(String(255), nullable=True)
    is_active             = Column(Boolean, default=True)
    created_at            = Column(DateTime(timezone=True), server_default=func.now())
    updated_at            = Column(DateTime(timezone=True), onupdate=func.now())



# ==========================================
# BATCH MANAGEMENT & ADVANCED SCHEDULING
# ==========================================

class Instructor(Base):
    __tablename__ = "instructors"
    id         = Column(Integer, primary_key=True, index=True)
    name       = Column(String(255), nullable=False)
    email      = Column(String(255), nullable=True)
    phone      = Column(String(50), nullable=True)
    gender     = Column(String(50), nullable=True)
    bio        = Column(Text, nullable=True)
    avatar_url = Column(String(500), nullable=True)
    qualification = Column(String(255), nullable=True)
    experience_years = Column(String(50), nullable=True)
    designation = Column(String(255), nullable=True)
    specialization = Column(String(255), nullable=True)
    teaching_hours = Column(String(50), nullable=True)
    rating = Column(String(50), nullable=True)
    social_linkedin = Column(String(500), nullable=True)
    social_twitter = Column(String(500), nullable=True)
    social_website = Column(String(500), nullable=True)
    intro_video_url = Column(String(500), nullable=True)
    achievements = Column(Text, nullable=True)
    is_active  = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())

    batches    = relationship("Batch", secondary="batch_instructors", back_populates="instructors")
    courses    = relationship("Course", secondary=course_instructors, back_populates="instructors")


class BatchInstructor(Base):
    __tablename__ = "batch_instructors"
    batch_id      = Column(Integer, ForeignKey("batches.id", ondelete="CASCADE"), primary_key=True)
    instructor_id = Column(Integer, ForeignKey("instructors.id", ondelete="CASCADE"), primary_key=True)


class Batch(Base):
    __tablename__ = "batches"
    id                  = Column(Integer, primary_key=True, index=True)
    course_id           = Column(Integer, ForeignKey("courses.id", ondelete="CASCADE"))
    name                = Column(String(255), nullable=False)
    batch_type          = Column(String(20), nullable=False, default="standard", server_default="standard")  # standard | ebook | micro (auto-created on instant-access purchase)
    mode                = Column(String(50), default="Online")      # Online, Offline, Hybrid
    meeting_url         = Column(String(500), nullable=True)
    status              = Column(String(50), default="Upcoming")    # Upcoming, Ongoing, Completed, Cancelled
    start_date          = Column(Date, nullable=True)
    end_date            = Column(Date, nullable=True)
    max_capacity        = Column(Integer, default=50)
    starting_count      = Column(Integer, default=0)   # fake head-start for public booking display
    enable_waitlist     = Column(Boolean, default=False)
    discount_amount     = Column(Float, nullable=True)
    enable_installments = Column(Boolean, default=False)
    created_at          = Column(DateTime(timezone=True), server_default=func.now())
    updated_at          = Column(DateTime(timezone=True), onupdate=func.now())

    course       = relationship("Course", backref=backref("batches", passive_deletes=True))
    instructors  = relationship("Instructor", secondary="batch_instructors", back_populates="batches")
    routines     = relationship("BatchRoutine", back_populates="batch", cascade="all, delete-orphan")
    content_drip = relationship("BatchContentDrip", back_populates="batch", cascade="all, delete-orphan")
    enrollments  = relationship("BatchEnrollment", back_populates="batch", cascade="all, delete-orphan")


class BatchRoutine(Base):
    __tablename__ = "batch_routines"
    id          = Column(Integer, primary_key=True, index=True)
    batch_id    = Column(Integer, ForeignKey("batches.id", ondelete="CASCADE"))
    day_of_week = Column(String(20), nullable=False) # e.g. "Monday", "Tuesday"
    start_time  = Column(String(20), nullable=True)  # Format: "10:00 AM" or Time
    end_time    = Column(String(20), nullable=True)
    
    batch = relationship("Batch", back_populates="routines")

class BatchContentDrip(Base):
    __tablename__ = "batch_content_drips"
    id            = Column(Integer, primary_key=True, index=True)
    batch_id      = Column(Integer, ForeignKey("batches.id", ondelete="CASCADE"))
    chapter_id    = Column(Integer, ForeignKey("chapters.id", ondelete="CASCADE"), nullable=True)
    live_class_id = Column(Integer, ForeignKey("chapter_live_classes.id", ondelete="CASCADE"), nullable=True)
    unlock_date   = Column(Date, nullable=False)
    
    batch      = relationship("Batch", back_populates="content_drip")
    chapter    = relationship("Chapter")
    live_class = relationship("ChapterLiveClass")


# ==========================================
# STUDENT MANAGEMENT & ENROLLMENTS
# ==========================================

class Student(Base):
    __tablename__ = "students"
    id                = Column(Integer, primary_key=True, index=True)
    first_name        = Column(String(100), nullable=False)
    last_name         = Column(String(100), nullable=True)
    email             = Column(String(255), unique=True, index=True, nullable=False)
    phone             = Column(String(50), nullable=True)
    alternative_phone = Column(String(50), nullable=True)
    is_active         = Column(Boolean, default=True)
    password_hash     = Column(String(255), nullable=True)

    # Personal Information
    date_of_birth     = Column(Date, nullable=True)
    gender            = Column(String(20), nullable=True)
    profile_photo_url = Column(Text, nullable=True)
    city              = Column(String(100), nullable=True)
    state             = Column(String(100), nullable=True)
    pin_code          = Column(String(20), nullable=True)
    address           = Column(Text, nullable=True)

    # Educational Qualification
    highest_qualification = Column(String(100), nullable=True)
    tenth_board           = Column(String(100), nullable=True)
    tenth_year            = Column(String(10), nullable=True)
    tenth_percentage      = Column(String(20), nullable=True)
    twelfth_board         = Column(String(100), nullable=True)
    twelfth_year          = Column(String(10), nullable=True)
    twelfth_percentage    = Column(String(20), nullable=True)
    twelfth_stream        = Column(String(50), nullable=True)
    graduation_degree     = Column(String(100), nullable=True)
    graduation_university = Column(String(255), nullable=True)
    graduation_year       = Column(String(10), nullable=True)
    graduation_cgpa       = Column(String(20), nullable=True)
    current_occupation    = Column(String(100), nullable=True)
    student_category      = Column(String(100), nullable=True)  # Business Owner | Working Professional | Students after 12th | Student After Graduation | Others (custom)

    # Identity & Documents
    aadhaar_number    = Column(String(20), nullable=True)
    pan_number        = Column(String(20), nullable=True)
    student_id_url    = Column(Text, nullable=True)

    # Professional Info
    job_title         = Column(String(150), nullable=True)
    company_name      = Column(String(255), nullable=True)
    work_experience   = Column(String(50), nullable=True)
    linkedin_url      = Column(Text, nullable=True)

    # LMS Specific
    source                  = Column(String(100), nullable=True)
    referral_code           = Column(String(50), nullable=True)
    preferred_language      = Column(String(50), nullable=True)
    emergency_contact_name  = Column(String(100), nullable=True)
    emergency_contact_phone = Column(String(50), nullable=True)

    created_at        = Column(DateTime(timezone=True), server_default=func.now())
    updated_at        = Column(DateTime(timezone=True), onupdate=func.now())

    enrollments       = relationship("BatchEnrollment", back_populates="student", cascade="all, delete-orphan")



class StudentPasswordReset(Base):
    """Single-use, HMAC-hashed password reset tokens for student panel."""
    __tablename__ = "student_password_resets"
    id           = Column(Integer, primary_key=True, index=True)
    student_id   = Column(Integer, ForeignKey("students.id", ondelete="CASCADE"), nullable=False, index=True)
    token_hash   = Column(String(64), nullable=False, index=True)   # HMAC-SHA256 hex of the raw token
    expires_at   = Column(DateTime(timezone=True), nullable=False)
    used_at      = Column(DateTime(timezone=True), nullable=True)   # set when consumed or invalidated
    requested_ip = Column(String(64), nullable=True)
    created_at   = Column(DateTime(timezone=True), server_default=func.now())

    student      = relationship("Student")


class BatchEnrollment(Base):
    __tablename__ = "batch_enrollments"
    id         = Column(Integer, primary_key=True, index=True)
    batch_id   = Column(Integer, ForeignKey("batches.id", ondelete="CASCADE"), nullable=False)
    student_id = Column(Integer, ForeignKey("students.id", ondelete="CASCADE"), nullable=False)
    join_date  = Column(Date, nullable=False, server_default=func.current_date())
    status     = Column(String(50), default="active") # active, suspended, graduated, cancelled, waitlisted

    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())
    
    batch      = relationship("Batch", back_populates="enrollments")
    student    = relationship("Student", back_populates="enrollments")


# ==========================================
# COURSE PROGRESS TRACKING
# ==========================================

class BatchChapterProgress(Base):
    """Tracks which chapters/topics have been covered in a batch (Teacher/Admin view)."""
    __tablename__ = "batch_chapter_progress"
    id          = Column(Integer, primary_key=True, index=True)
    batch_id    = Column(Integer, ForeignKey("batches.id", ondelete="CASCADE"), nullable=False)
    chapter_id  = Column(Integer, ForeignKey("chapters.id", ondelete="CASCADE"), nullable=False)
    
    is_completed   = Column(Boolean, default=False)
    completed_date = Column(Date, nullable=True)         # date this chapter was taught
    notes          = Column(Text, nullable=True)         # teacher's class notes
    
    created_at  = Column(DateTime(timezone=True), server_default=func.now())
    updated_at  = Column(DateTime(timezone=True), onupdate=func.now())

    batch   = relationship("Batch", backref="chapter_progress")
    chapter = relationship("Chapter")


class BatchStudentMaterialProgress(Base):
    """Tracks which materials (video/pdf) individual students have completed."""
    __tablename__ = "batch_student_material_progress"
    id          = Column(Integer, primary_key=True, index=True)
    batch_id    = Column(Integer, ForeignKey("batches.id", ondelete="CASCADE"), nullable=False)
    student_id  = Column(Integer, ForeignKey("students.id", ondelete="CASCADE"), nullable=False)
    material_id = Column(Integer, ForeignKey("course_materials.id", ondelete="CASCADE"), nullable=False)

    is_completed   = Column(Boolean, default=False)
    watch_time_sec = Column(Integer, default=0)          # seconds watched (for videos)
    last_accessed  = Column(DateTime(timezone=True), nullable=True)

    created_at  = Column(DateTime(timezone=True), server_default=func.now())
    updated_at  = Column(DateTime(timezone=True), onupdate=func.now())

    batch    = relationship("Batch")
    student  = relationship("Student")
    material = relationship("CourseMaterial")


class StudentEbookProgress(Base):
    """Resume-where-left marker for a student reading an eBook material."""
    __tablename__ = "student_ebook_progress"
    id                = Column(Integer, primary_key=True, index=True)
    student_id        = Column(Integer, ForeignKey("students.id", ondelete="CASCADE"), nullable=False)
    material_id       = Column(Integer, ForeignKey("course_materials.id", ondelete="CASCADE"), nullable=False)
    last_page         = Column(Integer, default=0)
    last_chapter_index = Column(Integer, nullable=True)
    last_accessed     = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    created_at        = Column(DateTime(timezone=True), server_default=func.now())

    student  = relationship("Student")
    material = relationship("CourseMaterial")

    __table_args__ = (
        Index("uq_student_ebook_progress", "student_id", "material_id", unique=True),
    )


class StudentEbookChapterProgress(Base):
    """Per-TOC-chapter completion inside an eBook material. chapter_index is the
    position inside CourseMaterial.ebook_toc."""
    __tablename__ = "student_ebook_chapter_progress"
    id            = Column(Integer, primary_key=True, index=True)
    student_id    = Column(Integer, ForeignKey("students.id", ondelete="CASCADE"), nullable=False)
    material_id   = Column(Integer, ForeignKey("course_materials.id", ondelete="CASCADE"), nullable=False)
    chapter_index = Column(Integer, nullable=False)
    is_completed  = Column(Boolean, default=True)
    completed_at  = Column(DateTime(timezone=True), nullable=True)
    created_at    = Column(DateTime(timezone=True), server_default=func.now())
    updated_at    = Column(DateTime(timezone=True), onupdate=func.now())

    __table_args__ = (
        Index("uq_student_ebook_chapter_progress", "student_id", "material_id", "chapter_index", unique=True),
    )


# ==========================================
# COURSE PURCHASE & PAYMENT TRACKING
# ==========================================

class CoursePurchase(Base):
    __tablename__ = "course_purchases"
    id            = Column(Integer, primary_key=True, index=True)
    student_id    = Column(Integer, ForeignKey("students.id", ondelete="CASCADE"), nullable=False)
    course_id     = Column(Integer, ForeignKey("courses.id", ondelete="CASCADE"), nullable=False)

    total_fee     = Column(Float, nullable=False)          # course price at time of purchase
    discount      = Column(Float, default=0.0)             # applied discount amount
    net_fee       = Column(Float, nullable=False)          # total_fee - discount
    paid_amount   = Column(Float, default=0.0)             # cumulative amount paid so far
    due_amount    = Column(Float, nullable=False)          # net_fee - paid_amount
    refunded_amount = Column(Float, default=0.0)           # amount refunded if cancelled

    status        = Column(String(50), default="active")   # active | completed | cancelled
    notes         = Column(Text, nullable=True)
    coupon_id     = Column(Integer, ForeignKey("coupons.id"), nullable=True)
    invoice_uuid  = Column(String(50), nullable=True, unique=True, index=True)

    # Installment fields
    is_installment        = Column(Boolean, default=False)
    total_installments    = Column(Integer, nullable=True)
    installment_frequency = Column(String(20), nullable=True)  # monthly|weekly|fortnightly|custom
    frequency_days        = Column(Integer, nullable=True)     # used when frequency='custom'
    first_payment_date    = Column(Date, nullable=True)

    is_active             = Column(Boolean, default=True)

    # Source tracking: slot_booking | admin_created | invoice_pending
    source                = Column(String(30), nullable=True)

    created_at    = Column(DateTime(timezone=True), server_default=func.now())
    updated_at    = Column(DateTime(timezone=True), onupdate=func.now())

    student         = relationship("Student", backref="course_purchases")
    course          = relationship("Course", backref=backref("purchases", passive_deletes=True))
    coupon          = relationship("Coupon")
    transactions    = relationship("PaymentTransaction", back_populates="purchase", cascade="all, delete-orphan")
    installments    = relationship("InstallmentSchedule", back_populates="purchase", cascade="all, delete-orphan", order_by="InstallmentSchedule.installment_no")


class PaymentTransaction(Base):
    __tablename__ = "payment_transactions"
    id            = Column(Integer, primary_key=True, index=True)
    purchase_id   = Column(Integer, ForeignKey("course_purchases.id", ondelete="CASCADE"), nullable=False)

    amount        = Column(Float, nullable=False)
    payment_method= Column(String(50), nullable=True)      # Cash | UPI | Bank Transfer | Cheque | Card
    reference_no  = Column(String(255), nullable=True)     # cheque/txn reference
    notes         = Column(Text, nullable=True)
    status        = Column(String(50), default="approved") # pending | approved | rejected
    screenshot_url = Column(String(500), nullable=True)    # UPI payment screenshot proof

    created_at    = Column(DateTime(timezone=True), server_default=func.now())

    purchase      = relationship("CoursePurchase", back_populates="transactions")


class MockTestEntitlement(Base):
    """Course-scoped paid mock-test purchase — the "second purchase" flow.
    One entitlement per (student, course); grants access to the course's
    configured mock test (courses.mock_test_exam_id)."""
    __tablename__ = "mock_test_entitlements"
    id                  = Column(Integer, primary_key=True, index=True)
    student_id          = Column(Integer, ForeignKey("students.id", ondelete="CASCADE"), nullable=False)
    course_id           = Column(Integer, ForeignKey("courses.id", ondelete="CASCADE"), nullable=False)
    exam_id             = Column(Integer, ForeignKey("exams.id", ondelete="SET NULL"), nullable=True)

    amount              = Column(Float, nullable=False)
    currency            = Column(String(10), default="INR")
    razorpay_order_id   = Column(String(64), nullable=True)
    razorpay_payment_id = Column(String(64), nullable=True)
    status              = Column(String(20), default="paid")   # paid | refunded

    created_at          = Column(DateTime(timezone=True), server_default=func.now())

    student = relationship("Student")
    course  = relationship("Course")
    exam    = relationship("Exam")

    __table_args__ = (
        Index("uq_mock_test_entitlement", "student_id", "course_id", unique=True),
        Index("uq_mock_test_entitlement_payment", "razorpay_payment_id", unique=True),
    )


class InstallmentSchedule(Base):
    __tablename__ = "installment_schedules"
    id              = Column(Integer, primary_key=True, index=True)
    purchase_id     = Column(Integer, ForeignKey("course_purchases.id", ondelete="CASCADE"), nullable=False)

    installment_no  = Column(Integer, nullable=False)          # 1, 2, 3 ...
    due_date        = Column(Date, nullable=False)             # auto-calculated
    amount          = Column(Float, nullable=False)            # amount due for this installment
    paid_amount     = Column(Float, default=0.0)              # how much has been paid
    status          = Column(String(20), default="pending")   # pending|paid|partial|overdue
    admin_seen_overdue = Column(Boolean, default=False)       # whether admin has seen this overdue item
    name            = Column(String(100), nullable=True)      # custom label e.g. "Booking Amount", "Admission Fee"

    payment_method  = Column(String(50), nullable=True)
    reference_no    = Column(String(255), nullable=True)
    notes           = Column(Text, nullable=True)
    paid_at         = Column(DateTime(timezone=True), nullable=True)

    created_at      = Column(DateTime(timezone=True), server_default=func.now())

    purchase        = relationship("CoursePurchase", back_populates="installments")

# ──────────────────────────────────────────────────
# ENTERPRISE PURCHASE FEATURES
# ──────────────────────────────────────────────────

class Coupon(Base):
    __tablename__ = "coupons"
    id             = Column(Integer, primary_key=True, index=True)
    code           = Column(String(50), unique=True, index=True)
    discount_type  = Column(String(20)) # 'percentage' or 'flat'
    discount_value = Column(Float, nullable=False)
    is_active      = Column(Boolean, default=True)
    valid_until    = Column(Date, nullable=True)
    usage_limit    = Column(Integer, nullable=True) # Max number of times this coupon can be used
    used_count     = Column(Integer, default=0)
    created_at     = Column(DateTime(timezone=True), server_default=func.now())


# ==========================================
# EXAM MANAGEMENT (DB-backed)
# ==========================================

class Exam(Base):
    """Exam template created in Masters > Curriculum > Exams."""
    __tablename__ = "exams"
    id              = Column(Integer, primary_key=True, index=True)
    code            = Column(String(100), unique=True, index=True)   # auto-generated e.g. exam_6wUsgvX23
    title           = Column(String(255), nullable=False)
    description     = Column(Text, nullable=True)

    category_id     = Column(Integer, ForeignKey("categories.id"), nullable=True)
    subcategory_id  = Column(Integer, ForeignKey("subcategories.id"), nullable=True)
    exam_type       = Column(String(100), nullable=True)             # Online Test | Offline Written etc.

    # Access control
    is_paid         = Column(Boolean, default=False)
    is_public       = Column(Boolean, default=True)
    status          = Column(String(50), default="Draft")            # Draft | Published

    # Settings (stored as columns for simplicity)
    duration_mode       = Column(String(20), default="Auto")         # Auto | Manual
    marks_mode          = Column(String(20), default="Auto")
    negative_marking    = Column(Boolean, default=False)
    pass_percentage     = Column(Float, default=60.0)
    shuffle_questions   = Column(Boolean, default=False)
    restrict_attempts   = Column(Boolean, default=False)
    number_of_attempts  = Column(Integer, nullable=True)
    show_leaderboard    = Column(Boolean, default=False)
    hide_solutions      = Column(Boolean, default=False)

    created_at      = Column(DateTime(timezone=True), server_default=func.now())
    updated_at      = Column(DateTime(timezone=True), onupdate=func.now())

    category        = relationship("Category")
    subcategory     = relationship("SubCategory")
    questions       = relationship("ExamQuestion", back_populates="exam", cascade="all, delete-orphan", order_by="ExamQuestion.order_position")
    assignments     = relationship("BatchExamAssignment", back_populates="exam", cascade="all, delete-orphan")


class ExamQuestion(Base):
    """Questions linked to an Exam template (references existing Question bank)."""
    __tablename__ = "exam_questions"
    id              = Column(Integer, primary_key=True, index=True)
    exam_id         = Column(Integer, ForeignKey("exams.id", ondelete="CASCADE"), nullable=False)
    question_id     = Column(Integer, ForeignKey("questions.id", ondelete="CASCADE"), nullable=False)
    order_position  = Column(Integer, default=0)
    marks           = Column(Float, default=1.0)
    negative_marks  = Column(Float, default=0.0)

    exam            = relationship("Exam", back_populates="questions")
    question        = relationship("Question")


class BatchExamAssignment(Base):
    """Assigns an Exam template to a specific Batch with a schedule."""
    __tablename__ = "batch_exam_assignments"
    id              = Column(Integer, primary_key=True, index=True)
    batch_id        = Column(Integer, ForeignKey("batches.id", ondelete="CASCADE"), nullable=False)
    exam_id         = Column(Integer, ForeignKey("exams.id", ondelete="CASCADE"), nullable=False)

    scheduled_start = Column(DateTime(timezone=True), nullable=True)
    scheduled_end   = Column(DateTime(timezone=True), nullable=True)
    pass_marks      = Column(Float, nullable=True)                   # override exam default
    duration_mins   = Column(Integer, nullable=True)                 # override exam duration
    notes           = Column(Text, nullable=True)
    status          = Column(String(50), default="scheduled")        # scheduled | active | completed | cancelled
    
    # Progress-Based Unlock
    unlock_condition_type  = Column(String(50), nullable=True)       # None, 'chapter', 'material'
    unlock_condition_value = Column(Integer, nullable=True)          # chapter_id or material_id

    created_at      = Column(DateTime(timezone=True), server_default=func.now())
    updated_at      = Column(DateTime(timezone=True), onupdate=func.now())

    batch           = relationship("Batch")
    exam            = relationship("Exam", back_populates="assignments")
    attempts        = relationship("StudentExamAttempt", back_populates="assignment", cascade="all, delete-orphan")


class StudentExamAttempt(Base):
    """A student's attempt at a batch-assigned exam (server-side timer authority)."""
    __tablename__ = "student_exam_attempts"
    id             = Column(Integer, primary_key=True, index=True)
    assignment_id  = Column(Integer, ForeignKey("batch_exam_assignments.id", ondelete="CASCADE"), nullable=False, index=True)
    student_id     = Column(Integer, ForeignKey("students.id", ondelete="CASCADE"), nullable=False, index=True)
    attempt_no     = Column(Integer, nullable=False, default=1)
    status         = Column(String(20), nullable=False, default="in_progress")  # in_progress | submitted | expired
    started_at     = Column(DateTime(timezone=True), server_default=func.now())
    submitted_at   = Column(DateTime(timezone=True), nullable=True)
    score          = Column(Float, nullable=True)
    total_marks    = Column(Float, nullable=True)
    passed         = Column(Boolean, nullable=True)
    question_order = Column(JSON, nullable=True)   # frozen question order when shuffle_questions is on

    created_at     = Column(DateTime(timezone=True), server_default=func.now())
    updated_at     = Column(DateTime(timezone=True), onupdate=func.now())

    assignment = relationship("BatchExamAssignment", back_populates="attempts")
    student    = relationship("Student")
    answers    = relationship("StudentExamAnswer", back_populates="attempt", cascade="all, delete-orphan")

    __table_args__ = (
        # One active attempt per student per assignment (enforced at DB level).
        Index(
            "uq_student_exam_attempts_active",
            "assignment_id", "student_id",
            unique=True,
            postgresql_where=text("status = 'in_progress'"),
        ),
    )


class StudentExamAnswer(Base):
    """Per-question saved answer inside an attempt. is_correct/marks_awarded are
    NULL until submit-time scoring (written answers may stay unscored)."""
    __tablename__ = "student_exam_answers"
    id                  = Column(Integer, primary_key=True, index=True)
    attempt_id          = Column(Integer, ForeignKey("student_exam_attempts.id", ondelete="CASCADE"), nullable=False, index=True)
    question_id         = Column(Integer, ForeignKey("questions.id", ondelete="CASCADE"), nullable=False)
    selected_option_ids = Column(JSON, nullable=True)    # list[question_options.id] for MSA/MMA/TOF
    answer_text         = Column(Text, nullable=True)    # written payload (SAQ and other types)
    is_correct          = Column(Boolean, nullable=True)
    marks_awarded       = Column(Float, nullable=True)
    created_at          = Column(DateTime(timezone=True), server_default=func.now())
    updated_at          = Column(DateTime(timezone=True), onupdate=func.now())

    attempt  = relationship("StudentExamAttempt", back_populates="answers")
    question = relationship("Question")


# ==========================================
# BLOG MANAGEMENT
# ==========================================

class BlogCategory(Base):
    __tablename__ = "blog_categories"
    id          = Column(Integer, primary_key=True, index=True)
    name        = Column(String(255), unique=True, nullable=False)
    slug        = Column(String(255), unique=True, nullable=False)
    description = Column(Text, nullable=True)
    color       = Column(String(20), nullable=True, default="#6366f1")  # hex colour for badge
    is_active   = Column(Boolean, default=True)
    created_at  = Column(DateTime(timezone=True), server_default=func.now())
    updated_at  = Column(DateTime(timezone=True), onupdate=func.now())

    subcategories = relationship("BlogSubCategory", back_populates="category", cascade="all, delete-orphan")
    posts         = relationship("BlogPost", back_populates="category")


class BlogSubCategory(Base):
    __tablename__ = "blog_subcategories"
    id          = Column(Integer, primary_key=True, index=True)
    category_id = Column(Integer, ForeignKey("blog_categories.id", ondelete="CASCADE"), nullable=False)
    name        = Column(String(255), nullable=False)
    slug        = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    is_active   = Column(Boolean, default=True)
    created_at  = Column(DateTime(timezone=True), server_default=func.now())
    updated_at  = Column(DateTime(timezone=True), onupdate=func.now())

    category = relationship("BlogCategory", back_populates="subcategories")
    posts    = relationship("BlogPost", back_populates="subcategory")


class BlogAuthor(Base):
    __tablename__ = "blog_authors"
    id            = Column(Integer, primary_key=True, index=True)
    name          = Column(String(255), nullable=False)
    bio           = Column(Text, nullable=True)
    profile_image = Column(Text, nullable=True)  # URL
    social_links  = Column(Text, nullable=True)  # JSON string of social links
    is_active     = Column(Boolean, default=True)
    created_at    = Column(DateTime(timezone=True), server_default=func.now())
    updated_at    = Column(DateTime(timezone=True), onupdate=func.now())

    posts         = relationship("BlogPost", back_populates="author")


class BlogRevision(Base):
    __tablename__ = "blog_revisions"
    id            = Column(Integer, primary_key=True, index=True)
    blog_id       = Column(Integer, ForeignKey("blog_posts.id", ondelete="CASCADE"), nullable=False)
    content       = Column(Text, nullable=False)  # The HTML content at this revision
    excerpt       = Column(Text, nullable=True)
    title         = Column(String(500), nullable=True)
    created_at    = Column(DateTime(timezone=True), server_default=func.now())

    post          = relationship("BlogPost", back_populates="revisions")


class BlogPost(Base):
    __tablename__ = "blog_posts"
    id              = Column(Integer, primary_key=True, index=True)

    # Core content
    title           = Column(String(500), nullable=False)
    slug            = Column(String(500), unique=True, nullable=False)
    excerpt         = Column(Text, nullable=True)        # short summary / subtitle
    content         = Column(Text, nullable=True)        # full HTML body

    # Media
    featured_image  = Column(Text, nullable=True)        # URL

    # Classification
    category_id     = Column(Integer, ForeignKey("blog_categories.id"), nullable=True)
    subcategory_id  = Column(Integer, ForeignKey("blog_subcategories.id"), nullable=True)
    tags            = Column(Text, nullable=True)         # comma-separated e.g. "python,tutorial"

    # Authorship
    author_id       = Column(Integer, ForeignKey("blog_authors.id", ondelete="SET NULL"), nullable=True)
    author_name     = Column(String(255), default="Admin") # Legacy
    author_avatar   = Column(Text, nullable=True)          # Legacy

    # Status lifecycle
    status          = Column(String(20), default="draft")  # draft | published | archived
    is_featured     = Column(Boolean, default=False)

    # Analytics
    reading_time    = Column(Integer, default=0)           # minutes (auto-computed)
    views           = Column(Integer, default=0)
    clap_count      = Column(Integer, default=0)

    # SEO
    seo_title       = Column(String(500), nullable=True)
    seo_description = Column(Text, nullable=True)
    seo_keywords    = Column(Text, nullable=True)

    # Timestamps
    published_at    = Column(DateTime(timezone=True), nullable=True)
    created_at      = Column(DateTime(timezone=True), server_default=func.now())
    updated_at      = Column(DateTime(timezone=True), onupdate=func.now())

    category    = relationship("BlogCategory", back_populates="posts")
    subcategory = relationship("BlogSubCategory", back_populates="posts")
    author      = relationship("BlogAuthor", back_populates="posts")
    revisions   = relationship("BlogRevision", back_populates="post", cascade="all, delete-orphan", order_by="desc(BlogRevision.created_at)")
    comments    = relationship("BlogComment", back_populates="post", cascade="all, delete-orphan", order_by="desc(BlogComment.created_at)")
    ratings     = relationship("BlogRating", back_populates="post", cascade="all, delete-orphan")
    reactions   = relationship("BlogReaction", back_populates="post", cascade="all, delete-orphan")
    view_events = relationship("BlogPostView", back_populates="post", cascade="all, delete-orphan")


class BlogPostView(Base):
    """One row per counted blog pageview (after IP+slug dedup).

    Enables time-series analytics (daily traffic chart in /admin/blogs) that the
    scalar BlogPost.views counter can't provide. ip_hash stores a SHA-256 hash
    (never the raw IP) so "unique viewers" can be computed without retaining
    personal data."""
    __tablename__ = "blog_post_views"
    id         = Column(Integer, primary_key=True, index=True)
    post_id    = Column(Integer, ForeignKey("blog_posts.id", ondelete="CASCADE"), nullable=False, index=True)
    viewed_at  = Column(DateTime(timezone=True), server_default=func.now(), nullable=False, index=True)
    ip_hash    = Column(String(64), nullable=True)

    post       = relationship("BlogPost", back_populates="view_events")


class StaticPage(Base):
    """Standalone CMS pages (e.g. Privacy Policy, Terms, About-Us variants).
    Mirrors BlogPost but without author/category/tags — pages are standalone."""
    __tablename__ = "static_pages"
    id              = Column(Integer, primary_key=True, index=True)
    title           = Column(String(500), nullable=False)
    slug            = Column(String(500), unique=True, nullable=False)
    excerpt         = Column(Text, nullable=True)        # optional subtitle/summary
    content         = Column(Text, nullable=True)        # full HTML body
    featured_image  = Column(Text, nullable=True)        # optional URL
    status          = Column(String(20), default="draft") # draft | published | archived
    seo_title       = Column(String(500), nullable=True)
    seo_description = Column(Text, nullable=True)
    seo_keywords    = Column(Text, nullable=True)
    show_in_sitemap = Column(Boolean, default=True)
    published_at    = Column(DateTime(timezone=True), nullable=True)
    created_at      = Column(DateTime(timezone=True), server_default=func.now())
    updated_at      = Column(DateTime(timezone=True), onupdate=func.now())


class BlogComment(Base):
    __tablename__ = "blog_comments"
    id          = Column(Integer, primary_key=True, index=True)
    post_id     = Column(Integer, ForeignKey("blog_posts.id", ondelete="CASCADE"), nullable=False)
    parent_id   = Column(Integer, ForeignKey("blog_comments.id", ondelete="CASCADE"), nullable=True)
    name        = Column(String(255), nullable=False)
    email       = Column(String(255), nullable=True)
    content     = Column(Text, nullable=False)
    is_approved = Column(Boolean, default=True)
    created_at  = Column(DateTime(timezone=True), server_default=func.now())
    updated_at  = Column(DateTime(timezone=True), onupdate=func.now())
    post        = relationship("BlogPost", back_populates="comments")
    replies     = relationship("BlogComment", back_populates="parent", cascade="all, delete-orphan")
    parent      = relationship("BlogComment", back_populates="replies", remote_side=[id])


class BlogRating(Base):
    __tablename__ = "blog_ratings"
    id          = Column(Integer, primary_key=True, index=True)
    post_id     = Column(Integer, ForeignKey("blog_posts.id", ondelete="CASCADE"), nullable=False)
    name        = Column(String(255), nullable=True)
    email       = Column(String(255), nullable=True)
    rating      = Column(Integer, nullable=False)  # 1-5
    review      = Column(Text, nullable=True)
    ip_hash     = Column(String(64), nullable=True)  # deduplication (one rating per IP per post)
    created_at  = Column(DateTime(timezone=True), server_default=func.now())
    post        = relationship("BlogPost", back_populates="ratings")


class BlogReaction(Base):
    __tablename__ = "blog_reactions"
    id          = Column(Integer, primary_key=True, index=True)
    post_id     = Column(Integer, ForeignKey("blog_posts.id", ondelete="CASCADE"), nullable=False)
    reaction_type = Column(String(20), nullable=False, default="clap")  # clap, like, love, fire
    ip_hash     = Column(String(64), nullable=True)  # deduplication
    created_at  = Column(DateTime(timezone=True), server_default=func.now())
    post        = relationship("BlogPost", back_populates="reactions")


class StudentTestimonial(Base):
    __tablename__ = "student_testimonials"
    id                = Column(Integer, primary_key=True, index=True)
    student_name      = Column(String(255), nullable=False)
    course_name       = Column(String(255), nullable=False)
    designation       = Column(String(255), nullable=True)
    feedback_text     = Column(Text, nullable=True)
    youtube_video_url = Column(Text, nullable=False)
    is_active         = Column(Boolean, default=True)
    created_at        = Column(DateTime(timezone=True), server_default=func.now())
    updated_at        = Column(DateTime(timezone=True), onupdate=func.now())


# ══════════════════════════════════════════════════════
#  CONTACT US — Settings, Banners, Inquiries
# ══════════════════════════════════════════════════════

class ContactSettings(Base):
    __tablename__ = "contact_settings"
    id              = Column(Integer, primary_key=True, index=True)
    # Contact Info
    phone1          = Column(String(50), nullable=True)
    phone2          = Column(String(50), nullable=True)
    whatsapp        = Column(String(50), nullable=True)
    email1          = Column(String(255), nullable=True)
    email2          = Column(String(255), nullable=True)
    # Address
    address_line1   = Column(String(255), nullable=True)
    address_line2   = Column(String(255), nullable=True)
    city            = Column(String(100), nullable=True)
    state           = Column(String(100), nullable=True)
    pin_code        = Column(String(20), nullable=True)
    country         = Column(String(100), nullable=True)
    # Office Hours
    weekday_hours   = Column(String(100), nullable=True)
    weekend_hours   = Column(String(100), nullable=True)
    # Map
    map_embed_url   = Column(Text, nullable=True)
    map_lat         = Column(String(30), nullable=True)
    map_lng         = Column(String(30), nullable=True)
    # Social Links
    facebook_url    = Column(String(500), nullable=True)
    instagram_url   = Column(String(500), nullable=True)
    linkedin_url    = Column(String(500), nullable=True)
    youtube_url     = Column(String(500), nullable=True)
    twitter_url     = Column(String(500), nullable=True)
    # Page content
    page_title       = Column(String(255), nullable=True)
    page_subtitle    = Column(String(500), nullable=True)
    get_in_touch_heading     = Column(String(255), nullable=True)
    get_in_touch_description = Column(Text, nullable=True)
    contact_email_label      = Column(String(100), nullable=True)
    contact_phone_label      = Column(String(100), nullable=True)
    registered_office_label  = Column(String(255), nullable=True)
    registered_office_city   = Column(String(100), nullable=True)
    registered_office_address = Column(Text, nullable=True)
    form_title       = Column(String(255), nullable=True)
    form_subtitle    = Column(String(500), nullable=True)
    state_options    = Column(Text, nullable=True)
    qualification_options = Column(Text, nullable=True)
    terms_text       = Column(Text, nullable=True)
    terms_url        = Column(String(500), nullable=True)
    success_message  = Column(Text, nullable=True)
    review_badges    = Column(Text, nullable=True)
    created_at      = Column(DateTime(timezone=True), server_default=func.now())
    updated_at      = Column(DateTime(timezone=True), onupdate=func.now())


class ContactBanner(Base):
    __tablename__ = "contact_banners"
    id          = Column(Integer, primary_key=True, index=True)
    image_url   = Column(Text, nullable=False)
    caption     = Column(String(255), nullable=True)
    order_index = Column(Integer, default=0)
    is_active   = Column(Boolean, default=True)
    created_at  = Column(DateTime(timezone=True), server_default=func.now())


class ContactInquiry(Base):
    __tablename__ = "contact_inquiries"
    id         = Column(Integer, primary_key=True, index=True)
    name       = Column(String(255), nullable=False)
    email      = Column(String(255), nullable=False)
    phone      = Column(String(50), nullable=True)
    interest      = Column(String(100), nullable=True)
    state         = Column(String(100), nullable=True)
    qualification = Column(String(100), nullable=True)
    message       = Column(Text, nullable=True)
    is_read       = Column(Boolean, default=False)
    created_at    = Column(DateTime(timezone=True), server_default=func.now())


# ══════════════════════════════════════════════════════
#  BROCHURE LEADS — Course brochure download lead capture
# ══════════════════════════════════════════════════════

class BrochureLead(Base):
    __tablename__ = "brochure_lead"
    id         = Column(Integer, primary_key=True, index=True)
    course_id  = Column(Integer, ForeignKey("courses.id", ondelete="SET NULL"), nullable=True, index=True)
    name       = Column(String(255), nullable=False)
    phone      = Column(String(50), nullable=False, index=True)
    email      = Column(String(255), nullable=True)
    lead_type  = Column(String(100), nullable=True)  # Student, Business Owner, Working Professional, Others
    source     = Column(String(100), default="brochure_download")
    is_read    = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


# ══════════════════════════════════════════════════════
#  GOOGLE API — Map API Key, Google Sign-In credentials
# ══════════════════════════════════════════════════════

class GoogleApiSettings(Base):
    __tablename__ = "google_api_settings"
    id              = Column(Integer, primary_key=True, index=True)
    google_map_api_key      = Column(String(500), nullable=True)
    google_client_id        = Column(String(500), nullable=True)
    google_client_secret    = Column(String(500), nullable=True)
    google_redirect_uri     = Column(String(500), nullable=True)
    enable_google_login     = Column(Boolean, default=False)
    created_at      = Column(DateTime(timezone=True), server_default=func.now())
    updated_at      = Column(DateTime(timezone=True), onupdate=func.now())


class PusherSettings(Base):
    __tablename__ = "pusher_settings"
    id            = Column(Integer, primary_key=True, index=True)
    app_id        = Column(String(255), nullable=True)
    key           = Column(String(255), nullable=True)
    secret        = Column(String(255), nullable=True)
    cluster       = Column(String(50), nullable=True)
    is_active     = Column(Boolean, default=False)
    created_at    = Column(DateTime(timezone=True), server_default=func.now())
    updated_at    = Column(DateTime(timezone=True), onupdate=func.now())


# ══════════════════════════════════════════════════════
#  ABOUT US — Settings, Banners, Core Values
# ══════════════════════════════════════════════════════

class AboutSettings(Base):
    __tablename__ = "about_settings"
    id                 = Column(Integer, primary_key=True, index=True)
    mission_statement  = Column(Text, nullable=True)
    vision_statement   = Column(Text, nullable=True)
    story_title        = Column(String(255), nullable=True)
    story_text         = Column(Text, nullable=True)
    stats_years        = Column(String(50), nullable=True)
    stats_students     = Column(String(50), nullable=True)
    stats_courses      = Column(String(50), nullable=True)
    director_name      = Column(String(255), nullable=True)
    director_title     = Column(String(255), nullable=True)
    director_message   = Column(Text, nullable=True)
    director_image_url = Column(Text, nullable=True)
    hero_eyebrow       = Column(String(255), nullable=True)
    hero_title         = Column(String(500), nullable=True)
    hero_subtitle      = Column(Text, nullable=True)
    hero_note          = Column(String(255), nullable=True)
    hero_image_1       = Column(Text, nullable=True)
    hero_image_2       = Column(Text, nullable=True)
    hero_image_3       = Column(Text, nullable=True)
    hero_image_4       = Column(Text, nullable=True)
    hero_image_5       = Column(Text, nullable=True)
    hero_image_6       = Column(Text, nullable=True)
    difference_eyebrow = Column(String(255), nullable=True)
    difference_title   = Column(String(500), nullable=True)
    difference_video_url = Column(Text, nullable=True)
    difference_at_iinm_heading = Column(String(255), nullable=True)
    difference_traditional_heading = Column(String(255), nullable=True)
    difference_rows_json = Column(Text, nullable=True)
    alumni_eyebrow     = Column(String(255), nullable=True)
    alumni_title       = Column(String(500), nullable=True)
    alumni_description = Column(Text, nullable=True)
    created_at         = Column(DateTime(timezone=True), server_default=func.now())
    updated_at         = Column(DateTime(timezone=True), onupdate=func.now())


class AboutBanner(Base):
    __tablename__ = "about_banners"
    id          = Column(Integer, primary_key=True, index=True)
    image_url   = Column(Text, nullable=False)
    caption     = Column(String(255), nullable=True)
    order_index = Column(Integer, default=0)
    is_active   = Column(Boolean, default=True)
    created_at  = Column(DateTime(timezone=True), server_default=func.now())


class AboutCoreValue(Base):
    __tablename__ = "about_core_values"
    id          = Column(Integer, primary_key=True, index=True)
    title       = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    icon_name   = Column(String(50), nullable=True)
    order_index = Column(Integer, default=0)
    created_at  = Column(DateTime(timezone=True), server_default=func.now())


class AboutFounder(Base):
    __tablename__ = "about_founder"
    id          = Column(Integer, primary_key=True, index=True)
    slot_key    = Column(String(50), nullable=False, unique=True, index=True)
    name        = Column(String(255), nullable=False)
    role        = Column(String(255), nullable=False)
    bio         = Column(Text, nullable=False)
    quote       = Column(Text, nullable=True)
    image_url         = Column(Text, nullable=True)
    video_url         = Column(String(512), nullable=True)
    linkedin_url      = Column(Text, nullable=True)
    business_logo_url = Column(Text, nullable=True)
    order_index       = Column(Integer, default=0, nullable=False)
    created_at  = Column(DateTime(timezone=True), server_default=func.now())
    updated_at  = Column(DateTime(timezone=True), onupdate=func.now())


class AboutGalleryItem(Base):
    __tablename__ = "about_gallery_item"
    id          = Column(Integer, primary_key=True, index=True)
    public_id   = Column(String(100), nullable=False, unique=True, index=True)
    image_url   = Column(Text, nullable=False)
    caption     = Column(String(500), nullable=True)
    order_index = Column(Integer, default=0, nullable=False)
    created_at  = Column(DateTime(timezone=True), server_default=func.now())
    updated_at  = Column(DateTime(timezone=True), onupdate=func.now())


class AboutTimelineItem(Base):
    __tablename__ = "about_timeline_item"
    id          = Column(Integer, primary_key=True, index=True)
    public_id   = Column(String(100), nullable=False, unique=True, index=True)
    year        = Column(String(50), nullable=False)
    title       = Column(String(255), nullable=False)
    description = Column(Text, nullable=False)
    icon_name   = Column(String(50), nullable=True)
    order_index = Column(Integer, default=0, nullable=False)
    created_at  = Column(DateTime(timezone=True), server_default=func.now())
    updated_at  = Column(DateTime(timezone=True), onupdate=func.now())


class AboutAlumniLogo(Base):
    __tablename__ = "about_alumni_logo"
    id          = Column(Integer, primary_key=True, index=True)
    public_id   = Column(String(100), nullable=False, unique=True, index=True)
    image_url   = Column(Text, nullable=False)
    order_index = Column(Integer, default=0, nullable=False)
    created_at  = Column(DateTime(timezone=True), server_default=func.now())
    updated_at  = Column(DateTime(timezone=True), onupdate=func.now())


# ══════════════════════════════════════════════════════
#  FAQ
# ══════════════════════════════════════════════════════

class FAQ(Base):
    __tablename__ = "faqs"
    id          = Column(Integer, primary_key=True, index=True)
    question    = Column(Text, nullable=False)
    answer      = Column(Text, nullable=False)
    is_active   = Column(Boolean, default=True)
    order_index = Column(Integer, default=0)
    created_at  = Column(DateTime(timezone=True), server_default=func.now())
    updated_at  = Column(DateTime(timezone=True), onupdate=func.now())


# ══════════════════════════════════════════════════════
#  LEADERSHIP TEAM
# ══════════════════════════════════════════════════════

class LeadershipTeam(Base):
    __tablename__ = "leadership_team"
    id          = Column(Integer, primary_key=True, index=True)
    name        = Column(String(255), nullable=False)
    designation = Column(String(255), nullable=True)
    bio         = Column(Text, nullable=True)
    image_url   = Column(String(512), nullable=True)
    video_url   = Column(String(512), nullable=True)
    order_index = Column(Integer, default=0)
    is_active   = Column(Boolean, default=True)
    created_at  = Column(DateTime(timezone=True), server_default=func.now())
    updated_at  = Column(DateTime(timezone=True), onupdate=func.now())


class NavbarItem(Base):
    __tablename__ = "navbar_item"
    id             = Column(Integer, primary_key=True, index=True)
    parent_id      = Column(Integer, ForeignKey("navbar_item.id", ondelete="CASCADE"), nullable=True)
    title          = Column(String(255), nullable=False)
    link           = Column(String(255), nullable=True)
    badge          = Column(String(50), nullable=True)
    description    = Column(Text, nullable=True)
    item_type      = Column(String(50), default="main")  # "main", "dropdown", "sidebar_item", "content_item", "footer_cta"
    order_position = Column(Integer, default=0, server_default=text('0'))
    icon           = Column(String(512), nullable=True)
    meta_data      = Column(Text, nullable=True)  # custom styles e.g. gradients
    
    # Self-referential relationship
    sub_items      = relationship("NavbarItem", back_populates="parent", cascade="all, delete-orphan", order_by="NavbarItem.order_position")
    parent         = relationship("NavbarItem", remote_side=[id], back_populates="sub_items")


class FooterMenuGroup(Base):
    __tablename__ = "footer_menu_groups"
    id             = Column(Integer, primary_key=True, index=True)
    title          = Column(String(100), nullable=False)
    order_position = Column(Integer, default=0, server_default=text('0'))
    created_at     = Column(DateTime(timezone=True), server_default=func.now())
    updated_at     = Column(DateTime(timezone=True), onupdate=func.now())

    items = relationship("FooterMenuItem", back_populates="group", cascade="all, delete-orphan", order_by="FooterMenuItem.order_position")


class FooterMenuItem(Base):
    __tablename__ = "footer_menu_items"
    id             = Column(Integer, primary_key=True, index=True)
    group_id       = Column(Integer, ForeignKey("footer_menu_groups.id", ondelete="CASCADE"), nullable=False)
    title          = Column(String(100), nullable=False)
    link           = Column(String(255), nullable=True)
    order_position = Column(Integer, default=0, server_default=text('0'))
    created_at     = Column(DateTime(timezone=True), server_default=func.now())
    updated_at     = Column(DateTime(timezone=True), onupdate=func.now())

    group = relationship("FooterMenuGroup", back_populates="items")


class FooterBottomLink(Base):
    __tablename__ = "footer_bottom_links"
    id             = Column(Integer, primary_key=True, index=True)
    title          = Column(String(100), nullable=False)
    link           = Column(String(255), nullable=True)
    order_position = Column(Integer, default=0, server_default=text('0'))
    created_at     = Column(DateTime(timezone=True), server_default=func.now())
    updated_at     = Column(DateTime(timezone=True), onupdate=func.now())


class HomeHeroContent(Base):
    __tablename__ = "home_hero_content"
    id            = Column(Integer, primary_key=True, index=True)
    content_json  = Column(Text, nullable=True)  # stores full hero slider JSON
    created_at    = Column(DateTime(timezone=True), server_default=func.now())
    updated_at    = Column(DateTime(timezone=True), onupdate=func.now())


class HomePartnerSection(Base):
    __tablename__ = "home_partner_section"
    id            = Column(Integer, primary_key=True, index=True)
    content_json  = Column(Text, nullable=True)  # stores full partner/trust section JSON
    created_at    = Column(DateTime(timezone=True), server_default=func.now())
    updated_at    = Column(DateTime(timezone=True), onupdate=func.now())


class HomeCourseCategory(Base):
    __tablename__ = "home_course_categories"
    id             = Column(Integer, primary_key=True, index=True)
    title          = Column(String(255), nullable=False)
    icon_url       = Column(Text, nullable=True) # Category's main icon Url
    tools_text     = Column(Text, nullable=True) # comma-separated tools list, e.g. "React, Node"
    tool_icons     = Column(Text, nullable=True) # JSON array of tool icon Url strings
    link_url       = Column(String(512), nullable=True) # clicking takes here
    bg_image_url   = Column(Text, nullable=True) # Custom abstract background image Url
    order_position = Column(Integer, default=0, server_default=text('0'))
    is_active      = Column(Boolean, default=True, server_default=text('true'))
    created_at     = Column(DateTime(timezone=True), server_default=func.now())
    updated_at     = Column(DateTime(timezone=True), onupdate=func.now())


class HomeJourneySection(Base):
    __tablename__ = "home_journey_sections"
    id            = Column(Integer, primary_key=True, index=True)
    content_json  = Column(Text, nullable=True)  # stores badge, heading, subheading JSON
    created_at    = Column(DateTime(timezone=True), server_default=func.now())
    updated_at    = Column(DateTime(timezone=True), onupdate=func.now())


class HomeJourneyMilestone(Base):
    __tablename__ = "home_journey_milestones"
    id             = Column(Integer, primary_key=True, index=True)
    tag            = Column(String(50), nullable=False)
    title          = Column(String(255), nullable=False)
    description    = Column(Text, nullable=False)
    accent_color   = Column(String(20), nullable=False, default="#00f0ff")
    scene_type     = Column(String(50), nullable=False, default="doubt_portal")
    order_position = Column(Integer, default=0, server_default=text('0'))
    is_active      = Column(Boolean, default=True, server_default=text('true'))
    created_at     = Column(DateTime(timezone=True), server_default=func.now())
    updated_at     = Column(DateTime(timezone=True), onupdate=func.now())


class HomeRecentCoursesSection(Base):
    __tablename__ = "home_recent_courses_sections"
    id                   = Column(Integer, primary_key=True, index=True)
    title                = Column(String(255), nullable=False, default="Get job-ready for an in-demand career")
    subtitle             = Column(String(500), nullable=True, default="No prior experience needed to get started.")
    cta_text             = Column(String(100), nullable=True, default="Explore programs")
    cta_link             = Column(String(512), nullable=True, default="/courses")
    background_image_url = Column(Text, nullable=True)
    course_ids_json      = Column(Text, nullable=True)  # JSON array of course IDs in display order
    is_active            = Column(Boolean, default=True, server_default=text('true'))
    created_at           = Column(DateTime(timezone=True), server_default=func.now())
    updated_at           = Column(DateTime(timezone=True), onupdate=func.now())


class HomeRecentCourseCard(Base):
    __tablename__ = "home_recent_course_cards"
    id             = Column(Integer, primary_key=True, index=True)
    title          = Column(String(255), nullable=False)
    slug           = Column(String(255), nullable=False, default="")
    description    = Column(Text, nullable=True)
    thumbnail_url  = Column(Text, nullable=True)
    instructor_name = Column(String(255), nullable=True)
    skill_level    = Column(String(50), nullable=True)
    price          = Column(Float, nullable=True)
    discount_price = Column(Float, nullable=True)
    price_usd      = Column(Float, nullable=True)
    discount_price_usd = Column(Float, nullable=True)
    currency       = Column(String(10), nullable=True, default="INR")
    is_free        = Column(Boolean, default=False, server_default=text('false'))
    has_certificate = Column(Boolean, default=True, server_default=text('true'))
    rating         = Column(Float, nullable=True)
    order_position = Column(Integer, default=0, server_default=text('0'))
    is_active      = Column(Boolean, default=True, server_default=text('true'))
    created_at     = Column(DateTime(timezone=True), server_default=func.now())
    updated_at     = Column(DateTime(timezone=True), onupdate=func.now())


class HomeFounderDesk(Base):
    __tablename__ = "home_founder_desk"
    id                = Column(Integer, primary_key=True, index=True)
    badge_text        = Column(String(255), nullable=True, default="Industry Insights")
    title             = Column(String(500), nullable=False, default="Industry Updates by Founder")
    typewriter_words_json = Column(Text, nullable=True)  # JSON array of words for typewriter effect
    description       = Column(Text, nullable=True)
    cta_text          = Column(String(100), nullable=True, default="Read All Updates")
    cta_link          = Column(String(512), nullable=True, default="/blog")
    secondary_cta_text = Column(String(100), nullable=True, default="Contact Us")
    secondary_cta_link = Column(String(512), nullable=True, default="/contact-us")
    founder_image_url = Column(Text, nullable=True)
    founder_name      = Column(String(255), nullable=True)
    founder_role      = Column(String(255), nullable=True)
    founder_quote     = Column(Text, nullable=True)
    right_card_title  = Column(String(255), nullable=True, default="Latest from the Founder")
    right_card_body   = Column(Text, nullable=True)
    background_image_url = Column(Text, nullable=True)
    video_youtube_id  = Column(String(20), nullable=True)
    is_active         = Column(Boolean, default=True, server_default=text('true'))
    created_at        = Column(DateTime(timezone=True), server_default=func.now())
    updated_at        = Column(DateTime(timezone=True), onupdate=func.now())


class HomeStudentReelsSection(Base):
    __tablename__ = "home_student_reels_sections"
    id        = Column(Integer, primary_key=True, index=True)
    title     = Column(String(255), nullable=False, default="Students POV")
    subtitle  = Column(String(500), nullable=True, default="Real stories from real students")
    is_active = Column(Boolean, default=True, server_default=text('true'))
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())


class HomeStudentReel(Base):
    __tablename__ = "home_student_reels"
    id               = Column(Integer, primary_key=True, index=True)
    youtube_video_id = Column(String(20), nullable=False)
    title            = Column(String(255), nullable=True)
    student_name     = Column(String(255), nullable=True)
    description      = Column(Text, nullable=True)
    thumbnail_url    = Column(Text, nullable=True)
    order_position   = Column(Integer, default=0, server_default=text('0'))
    is_active        = Column(Boolean, default=True, server_default=text('true'))
    created_at       = Column(DateTime(timezone=True), server_default=func.now())
    updated_at       = Column(DateTime(timezone=True), onupdate=func.now())


class HomeLearnerReviewsSection(Base):
    __tablename__ = "home_learner_reviews_sections"
    id        = Column(Integer, primary_key=True, index=True)
    title     = Column(String(255), nullable=False, default="Trusted by Thousands AI Skill Learners")
    subtitle  = Column(String(500), nullable=True, default="Discover why learners choose IINM for their AI journey and career growth.")
    label     = Column(String(100), nullable=False, default="Wall of Love")
    is_active = Column(Boolean, default=True, server_default=text('true'))
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())


class HomeLearnerReview(Base):
    __tablename__ = "home_learner_reviews"
    id               = Column(Integer, primary_key=True, index=True)
    student_name     = Column(String(255), nullable=False)
    role_title       = Column(String(255), nullable=True)
    company_name     = Column(String(255), nullable=True)
    feedback_text    = Column(Text, nullable=False)
    avatar_url       = Column(Text, nullable=True)
    star_rating      = Column(Integer, default=5, server_default=text('5'))
    order_position   = Column(Integer, default=0, server_default=text('0'))
    is_active        = Column(Boolean, default=True, server_default=text('true'))
    created_at       = Column(DateTime(timezone=True), server_default=func.now())
    updated_at       = Column(DateTime(timezone=True), onupdate=func.now())


class HomeAIEcosystemSection(Base):
    __tablename__ = "home_ai_ecosystem_sections"
    id            = Column(Integer, primary_key=True, index=True)
    content_json  = Column(Text, nullable=True)
    created_at    = Column(DateTime(timezone=True), server_default=func.now())
    updated_at    = Column(DateTime(timezone=True), onupdate=func.now())


class HomeCTASection(Base):
    __tablename__ = "home_cta_sections"
    id            = Column(Integer, primary_key=True, index=True)
    content_json  = Column(Text, nullable=True)
    created_at    = Column(DateTime(timezone=True), server_default=func.now())
    updated_at    = Column(DateTime(timezone=True), onupdate=func.now())


class HomeAIEcosystemCard(Base):
    __tablename__ = "home_ai_ecosystem_cards"
    id             = Column(Integer, primary_key=True, index=True)
    title          = Column(String(255), nullable=False)
    description    = Column(Text, nullable=False)
    accent_color   = Column(String(20), nullable=False, default="#e63946")
    order_position = Column(Integer, default=0, server_default=text('0'))
    is_active      = Column(Boolean, default=True, server_default=text('true'))
    created_at     = Column(DateTime(timezone=True), server_default=func.now())
    updated_at     = Column(DateTime(timezone=True), onupdate=func.now())


class CourseExtendedContent(Base):
    __tablename__ = "course_extended_contents"
    id                  = Column(Integer, primary_key=True, index=True)
    course_id           = Column(Integer, ForeignKey("courses.id", ondelete="CASCADE"), unique=True, index=True, nullable=False)
    hero_badges_json    = Column(Text, nullable=True) # JSON: badge list, video preview, market stats pill
    hiring_companies_json = Column(Text, nullable=True) # JSON: hiring partner logos & names
    market_impact_json  = Column(Text, nullable=True) # JSON: market demand cards, quote, growth stats
    who_is_for_json     = Column(Text, nullable=True) # JSON: target persona cards
    career_outcomes_json = Column(Text, nullable=True) # JSON: salary hike stats & alumni placement cards
    projects_json       = Column(Text, nullable=True) # JSON: capstone projects (#projects_sec)
    comparison_matrix_json = Column(Text, nullable=True) # JSON: feature comparison rows (IINM vs Others)
    video_testimonials_json = Column(Text, nullable=True) # JSON: video review cards
    certificates_json   = Column(Text, nullable=True) # JSON: industry-recognized certificate images/titles
    faqs_json           = Column(Text, nullable=True) # JSON: course specific FAQs
    video_playlist_json = Column(Text, nullable=True) # JSON: video player with playlist section
    tools_covered_json  = Column(Text, nullable=True) # JSON: tools covered marquee section
    created_at          = Column(DateTime(timezone=True), server_default=func.now())
    updated_at          = Column(DateTime(timezone=True), onupdate=func.now())

    course              = relationship("Course", back_populates="extended_content")


# ══════════════════════════════════════════════════════
#  SEO / AEO TABLES (additive — no existing tables touched)
# ══════════════════════════════════════════════════════

class SeoPageMeta(Base):
    """Per-page SEO overrides for static pages (home, about_us, contact_us, blog_list, courses_list)."""
    __tablename__ = "seo_page_meta"
    id              = Column(Integer, primary_key=True, index=True)
    page_key        = Column(String(100), unique=True, index=True)  # "home", "about_us", "contact_us", "blog_list", "courses_list"
    seo_title       = Column(String(255), nullable=True)
    seo_description = Column(Text, nullable=True)
    seo_keywords    = Column(Text, nullable=True)
    canonical_path  = Column(String(255), nullable=True)
    og_image_url    = Column(Text, nullable=True)
    schema_json     = Column(Text, nullable=True)   # extra JSON-LD for this page
    # ── Indexing controls (admin-controlled; None → sensible default in code) ──
    robots_index      = Column(Boolean, nullable=True)   # None → True
    robots_follow     = Column(Boolean, nullable=True)   # None → True
    include_in_sitemap = Column(Boolean, nullable=True)  # None → True
    include_in_llms    = Column(Boolean, nullable=True)  # None → True
    schema_enabled     = Column(Boolean, nullable=True)  # None → True
    meta_updated_at  = Column(DateTime(timezone=True), nullable=True)  # stamped on admin save
    updated_at      = Column(DateTime(timezone=True), onupdate=func.now())


class Redirect(Base):
    """URL redirect rules (301/302) for SEO link-juice preservation."""
    __tablename__ = "redirects"
    id          = Column(Integer, primary_key=True, index=True)
    from_path   = Column(String(500), unique=True, index=True, nullable=False)
    to_path     = Column(String(500), nullable=False)
    status_code = Column(Integer, default=301)   # 301 | 302
    is_active   = Column(Boolean, default=True)
    created_at  = Column(DateTime(timezone=True), server_default=func.now())


class CourseFaq(Base):
    """Course-specific FAQs for AEO + FAQPage schema (separate from global FAQ table)."""
    __tablename__ = "course_faqs"
    id          = Column(Integer, primary_key=True, index=True)
    course_id   = Column(Integer, ForeignKey("courses.id", ondelete="CASCADE"), nullable=False, index=True)
    question    = Column(Text, nullable=False)
    answer      = Column(Text, nullable=False)
    order_index = Column(Integer, default=0)
    is_active   = Column(Boolean, default=True)
    created_at  = Column(DateTime(timezone=True), server_default=func.now())


class GscProperty(Base):
    """Google Search Console property (site URL)."""
    __tablename__ = "gsc_properties"
    id          = Column(Integer, primary_key=True, index=True)
    site_url    = Column(String(500), unique=True, nullable=False)  # e.g. https://iinmedu.com/
    is_default  = Column(Boolean, default=False)


class GscQueryStat(Base):
    """Cached Google Search Console query stats (synced via API)."""
    __tablename__ = "gsc_query_stats"
    id          = Column(Integer, primary_key=True, index=True)
    property_id = Column(Integer, ForeignKey("gsc_properties.id", ondelete="CASCADE"), index=True)
    query       = Column(String(500), index=True)
    page        = Column(String(500), nullable=True)
    impressions = Column(Integer, default=0)
    clicks      = Column(Integer, default=0)
    ctr         = Column(Float, default=0)
    position    = Column(Float, default=0)
    date        = Column(Date, index=True)


class SeoFooterDirectory(Base):
    """SEO Internal Links Directory (Footer Keyword Cloud Section) above the footer on all pages."""
    __tablename__ = "seo_footer_directories"
    id           = Column(Integer, primary_key=True, index=True)
    tagline      = Column(String(255), default="#Create Impact", nullable=True)
    show_tagline = Column(Boolean, default=True)
    is_active    = Column(Boolean, default=True)
    data_json    = Column(Text, nullable=True)  # JSON formatted categories and link items
    created_at   = Column(DateTime(timezone=True), server_default=func.now())
    updated_at   = Column(DateTime(timezone=True), onupdate=func.now())



# ══════════════════════════════════════════════════════
#  CAREER MODULE — positions, job posts, applications
# ══════════════════════════════════════════════════════

class CareerSettings(Base):
    """Singleton row holding public Career page content."""
    __tablename__ = "career_settings"
    id                       = Column(Integer, primary_key=True, index=True)
    hero_eyebrow             = Column(String(255), nullable=True)
    hero_title               = Column(String(500), nullable=True)
    hero_subtitle            = Column(Text, nullable=True)
    hero_image_url           = Column(Text, nullable=True)
    intro_eyebrow            = Column(String(255), nullable=True)
    intro_title              = Column(String(500), nullable=True)
    intro_text               = Column(Text, nullable=True)
    culture_eyebrow          = Column(String(255), nullable=True)
    culture_title            = Column(String(500), nullable=True)
    culture_text             = Column(Text, nullable=True)
    culture_image_url        = Column(Text, nullable=True)
    perks_json               = Column(Text, nullable=True)   # JSON array of {icon,title,description}
    cta_eyebrow              = Column(String(255), nullable=True)
    cta_title                = Column(String(500), nullable=True)
    cta_text                 = Column(Text, nullable=True)
    cta_button_label         = Column(String(100), nullable=True)
    open_form_title          = Column(String(255), nullable=True)
    open_form_subtitle       = Column(Text, nullable=True)
    open_form_success_message= Column(Text, nullable=True)
    email_to_notify          = Column(String(255), nullable=True)
    updated_at               = Column(DateTime(timezone=True), onupdate=func.now(), server_default=func.now())


class CareerCategory(Base):
    """Dynamic career category / sector / organization segment (e.g. Faculty, AI Tech, Corporate Partners)."""
    __tablename__ = "career_categories"
    id            = Column(Integer, primary_key=True, index=True)
    name          = Column(String(255), nullable=False)
    slug          = Column(String(255), unique=True, index=True, nullable=False)
    description   = Column(Text, nullable=True)
    icon          = Column(String(100), nullable=True)
    badge_color   = Column(String(50), nullable=True)
    is_active     = Column(Boolean, default=True)
    display_order = Column(Integer, default=0)
    created_at    = Column(DateTime(timezone=True), server_default=func.now())
    updated_at    = Column(DateTime(timezone=True), onupdate=func.now(), server_default=func.now())


class CareerPosition(Base):
    """Reusable role template (master) — e.g. Faculty, Counsellor."""
    __tablename__ = "career_positions"
    id          = Column(Integer, primary_key=True, index=True)
    title       = Column(String(255), nullable=False)
    slug        = Column(String(255), unique=True, index=True, nullable=False)
    department  = Column(String(100), nullable=True)
    description = Column(Text, nullable=True)
    is_active   = Column(Boolean, default=True)
    created_at  = Column(DateTime(timezone=True), server_default=func.now())
    updated_at  = Column(DateTime(timezone=True), onupdate=func.now(), server_default=func.now())


class CareerJobPost(Base):
    """A published opening tied to a CareerCategory and optionally CareerPosition."""
    __tablename__ = "career_job_posts"
    id                  = Column(Integer, primary_key=True, index=True)
    category_id         = Column(Integer, ForeignKey("career_categories.id", ondelete="SET NULL"), nullable=True, index=True)
    position_id         = Column(Integer, ForeignKey("career_positions.id", ondelete="SET NULL"), nullable=True, index=True)
    title               = Column(String(255), nullable=False)
    slug                = Column(String(255), unique=True, index=True, nullable=False)
    featured_image_url  = Column(Text, nullable=True)
    company_name        = Column(String(255), nullable=True)        # defaults to IINM or partner employer name
    company_logo_url    = Column(Text, nullable=True)
    summary             = Column(Text, nullable=True)
    description         = Column(Text, nullable=True)
    requirements        = Column(Text, nullable=True)
    responsibilities   = Column(Text, nullable=True)
    location            = Column(String(100), nullable=True)
    job_type            = Column(String(50), default="full_time")   # full_time/part_time/contract/internship/remote
    experience_min      = Column(Integer, nullable=True)
    experience_max      = Column(Integer, nullable=True)
    salary_min          = Column(Integer, nullable=True)
    salary_max          = Column(Integer, nullable=True)
    salary_currency     = Column(String(10), default="INR")
    vacancies           = Column(Integer, default=1)
    application_deadline= Column(Date, nullable=True)
    status              = Column(String(20), default="open")        # open/closed/draft
    is_featured         = Column(Boolean, default=False)
    is_pinned           = Column(Boolean, default=False, nullable=False)
    tags                = Column(JSON, nullable=True, default=list) # e.g. ["AI", "EdTech", "Admissions"]
    application_type    = Column(String(20), default="internal", nullable=False) # internal (on-site modal) / external (redirect)
    external_apply_url  = Column(Text, nullable=True)               # URL if application_type == external
    created_at          = Column(DateTime(timezone=True), server_default=func.now())
    updated_at          = Column(DateTime(timezone=True), onupdate=func.now(), server_default=func.now())
    published_at        = Column(DateTime(timezone=True), nullable=True)


class CareerApplication(Base):
    """A candidate's submission (Job Request)."""
    __tablename__ = "career_applications"
    id                  = Column(Integer, primary_key=True, index=True)
    job_post_id         = Column(Integer, ForeignKey("career_job_posts.id", ondelete="SET NULL"), nullable=True, index=True)
    full_name           = Column(String(255), nullable=False)
    email               = Column(String(255), nullable=False)
    phone               = Column(String(50), nullable=True)
    cv_url              = Column(String(500), nullable=True)
    cover_note          = Column(Text, nullable=True)
    linkedin_url        = Column(String(500), nullable=True)
    github_url          = Column(String(500), nullable=True)
    portfolio_url       = Column(String(500), nullable=True)
    twitter_url         = Column(String(500), nullable=True)
    expected_salary     = Column(Integer, nullable=True)
    notice_period_days  = Column(Integer, nullable=True)
    years_experience    = Column(Integer, nullable=True)
    status              = Column(String(20), default="new")   # new/reviewing/interview/hired/rejected
    admin_notes         = Column(Text, nullable=True)
    is_read             = Column(Boolean, default=False)
    created_at          = Column(DateTime(timezone=True), server_default=func.now())
    updated_at          = Column(DateTime(timezone=True), onupdate=func.now(), server_default=func.now())


class MissionVisionSettings(Base):
    """Institutional Mission, Vision, Objectives, and Trust settings for /mission-vision."""
    __tablename__ = "mission_vision_settings"
    id                     = Column(Integer, primary_key=True, index=True)
    # Hero Section
    hero_eyebrow           = Column(String(255), nullable=True)
    hero_title             = Column(String(255), nullable=True)
    hero_text              = Column(Text, nullable=True)
    hero_stats_json        = Column(Text, nullable=True)
    hero_credentials_json  = Column(Text, nullable=True)

    # Statutory Accreditations Section
    trust_eyebrow          = Column(String(255), nullable=True)
    trust_title            = Column(String(255), nullable=True)
    trust_desc             = Column(Text, nullable=True)
    trust_cards_json       = Column(Text, nullable=True)

    # Pillars Section
    pillars_eyebrow        = Column(String(255), nullable=True)
    pillars_title          = Column(String(255), nullable=True)
    pillars_desc           = Column(Text, nullable=True)
    mission_tag            = Column(String(100), nullable=True)
    mission_title          = Column(String(255), nullable=True)
    mission_statement      = Column(Text, nullable=True)
    mission_points_json    = Column(Text, nullable=True)
    vision_tag             = Column(String(100), nullable=True)
    vision_title           = Column(String(255), nullable=True)
    vision_statement       = Column(Text, nullable=True)
    vision_points_json     = Column(Text, nullable=True)

    # Strategic Objectives Section
    objectives_eyebrow     = Column(String(255), nullable=True)
    objectives_title       = Column(String(255), nullable=True)
    objectives_desc        = Column(Text, nullable=True)
    objectives_cards_json  = Column(Text, nullable=True)

    # Core Values & Leadership Section
    values_eyebrow         = Column(String(255), nullable=True)
    values_title           = Column(String(255), nullable=True)
    values_desc            = Column(Text, nullable=True)
    values_cards_json      = Column(Text, nullable=True)
    director_quote         = Column(Text, nullable=True)
    director_name          = Column(String(255), nullable=True)
    director_title         = Column(String(255), nullable=True)
    director_image_url     = Column(Text, nullable=True)

    # CTA Section
    cta_title              = Column(String(255), nullable=True)
    cta_desc               = Column(Text, nullable=True)
    cta_primary_btn_text   = Column(String(100), nullable=True)
    cta_primary_btn_link   = Column(String(255), nullable=True)
    cta_secondary_btn_text = Column(String(100), nullable=True)
    cta_secondary_btn_link = Column(String(255), nullable=True)

    # SEO & AEO (Answer Engine Optimization)
    seo_title              = Column(String(255), nullable=True)
    seo_description        = Column(Text, nullable=True)
    seo_keywords           = Column(Text, nullable=True)
    canonical_url          = Column(String(255), nullable=True)
    og_image_url           = Column(Text, nullable=True)
    aeo_faqs_json          = Column(Text, nullable=True)

    updated_at             = Column(DateTime(timezone=True), onupdate=func.now(), server_default=func.now())


class CertificationPageSettings(Base):
    """Institutional Certifications, Quality Accreditations, and Document Gallery for /certification."""
    __tablename__ = "certification_page_settings"
    id                     = Column(Integer, primary_key=True, index=True)

    # Hero Section
    hero_eyebrow           = Column(String(255), nullable=True)
    hero_title             = Column(String(255), nullable=True)
    hero_subtitle          = Column(String(255), nullable=True)
    hero_text              = Column(Text, nullable=True)
    hero_badges_json       = Column(Text, nullable=True)
    hero_card_rows_json    = Column(Text, nullable=True)

    # Statutory Accreditations & Standards Section
    standards_eyebrow      = Column(String(255), nullable=True)
    standards_title        = Column(String(255), nullable=True)
    standards_desc         = Column(Text, nullable=True)
    standards_cards_json   = Column(Text, nullable=True)

    # Scanned Documents Gallery Section
    gallery_eyebrow        = Column(String(255), nullable=True)
    gallery_title          = Column(String(255), nullable=True)
    gallery_desc           = Column(Text, nullable=True)
    gallery_items_json     = Column(Text, nullable=True)

    # Academic & Skill Development Partnerships Section
    partners_eyebrow       = Column(String(255), nullable=True)
    partners_title         = Column(String(255), nullable=True)
    partners_desc          = Column(Text, nullable=True)
    partners_cards_json    = Column(Text, nullable=True)

    # Online Verification System Section
    verification_eyebrow   = Column(String(255), nullable=True)
    verification_title     = Column(String(255), nullable=True)
    verification_desc      = Column(Text, nullable=True)
    verification_steps_json= Column(Text, nullable=True)
    verification_portal_url= Column(String(255), nullable=True)

    # CTA Section
    cta_title              = Column(String(255), nullable=True)
    cta_desc               = Column(Text, nullable=True)
    cta_primary_btn_text   = Column(String(100), nullable=True)
    cta_primary_btn_link   = Column(String(255), nullable=True)
    cta_secondary_btn_text = Column(String(100), nullable=True)
    cta_secondary_btn_link = Column(String(255), nullable=True)

    # SEO & AEO
    seo_title              = Column(String(255), nullable=True)
    seo_description        = Column(Text, nullable=True)
    seo_keywords           = Column(Text, nullable=True)
    canonical_url          = Column(String(255), nullable=True)
    og_image_url           = Column(Text, nullable=True)
    aeo_faqs_json          = Column(Text, nullable=True)

    updated_at             = Column(DateTime(timezone=True), onupdate=func.now(), server_default=func.now())


class OurTeamPageSettings(Base):
    """Institutional Team, Faculty, and Mentorship Directory for /our-team."""
    __tablename__ = "our_team_page_settings"
    id                     = Column(Integer, primary_key=True, index=True)

    # Hero Section
    hero_eyebrow           = Column(String(255), nullable=True)
    hero_title             = Column(String(255), nullable=True)
    hero_subtitle          = Column(String(255), nullable=True)
    hero_text              = Column(Text, nullable=True)
    hero_badges_json       = Column(Text, nullable=True)
    hero_card_rows_json    = Column(Text, nullable=True)

    # Executive Leadership & Governing Council
    executive_eyebrow      = Column(String(255), nullable=True)
    executive_title        = Column(String(255), nullable=True)
    executive_desc         = Column(Text, nullable=True)
    executive_cards_json   = Column(Text, nullable=True)

    # Faculty & Mentors Directory
    team_eyebrow           = Column(String(255), nullable=True)
    team_title             = Column(String(255), nullable=True)
    team_desc              = Column(Text, nullable=True)
    team_categories_json   = Column(Text, nullable=True)
    team_members_json      = Column(Text, nullable=True)

    # Where Our Mentors & Faculty Come From (Marquee)
    affiliations_eyebrow   = Column(String(255), nullable=True)
    affiliations_title     = Column(String(255), nullable=True)
    affiliations_desc      = Column(Text, nullable=True)
    affiliations_logos_json= Column(Text, nullable=True)

    # Mentorship Framework & Pedagogy
    framework_eyebrow      = Column(String(255), nullable=True)
    framework_title        = Column(String(255), nullable=True)
    framework_desc         = Column(Text, nullable=True)
    framework_cards_json   = Column(Text, nullable=True)

    # CTA Section
    cta_title              = Column(String(255), nullable=True)
    cta_desc               = Column(Text, nullable=True)
    cta_primary_btn_text   = Column(String(100), nullable=True)
    cta_primary_btn_link   = Column(String(255), nullable=True)
    cta_secondary_btn_text = Column(String(100), nullable=True)
    cta_secondary_btn_link = Column(String(255), nullable=True)

    # SEO & AEO
    seo_title              = Column(String(255), nullable=True)
    seo_description        = Column(Text, nullable=True)
    seo_keywords           = Column(Text, nullable=True)
    canonical_url          = Column(String(255), nullable=True)
    og_image_url           = Column(Text, nullable=True)
    aeo_faqs_json          = Column(Text, nullable=True)

    updated_at             = Column(DateTime(timezone=True), onupdate=func.now(), server_default=func.now())


class SampleCertificatePageSettings(Base):
    __tablename__ = "sample_certificate_page_settings"

    id                     = Column(Integer, primary_key=True, autoincrement=True)

    # Hero Section
    hero_eyebrow           = Column(String(255), nullable=True)
    hero_title             = Column(String(255), nullable=True)
    hero_subtitle          = Column(String(255), nullable=True)
    hero_text              = Column(Text, nullable=True)
    hero_badges_json       = Column(Text, nullable=True)
    hero_card_rows_json    = Column(Text, nullable=True)

    # Certificate Verification Gateway
    verify_eyebrow         = Column(String(255), nullable=True)
    verify_title           = Column(String(255), nullable=True)
    verify_desc            = Column(Text, nullable=True)
    verify_portal_url      = Column(String(255), nullable=True)
    verify_steps_json      = Column(Text, nullable=True)

    # Course Sample Certificates Showcase
    gallery_eyebrow        = Column(String(255), nullable=True)
    gallery_title          = Column(String(255), nullable=True)
    gallery_desc           = Column(Text, nullable=True)
    gallery_categories_json= Column(Text, nullable=True)
    sample_certificates_json = Column(Text, nullable=True)

    # Tamper-Proof Security Features
    security_eyebrow       = Column(String(255), nullable=True)
    security_title         = Column(String(255), nullable=True)
    security_desc          = Column(Text, nullable=True)
    security_features_json = Column(Text, nullable=True)

    # CTA Section
    cta_title              = Column(String(255), nullable=True)
    cta_desc               = Column(Text, nullable=True)
    cta_primary_btn_text   = Column(String(100), nullable=True)
    cta_primary_btn_link   = Column(String(255), nullable=True)
    cta_secondary_btn_text = Column(String(100), nullable=True)
    cta_secondary_btn_link = Column(String(255), nullable=True)

    # SEO & AEO
    seo_title              = Column(String(255), nullable=True)
    seo_description        = Column(Text, nullable=True)
    seo_keywords           = Column(Text, nullable=True)
    canonical_url          = Column(String(255), nullable=True)
    og_image_url           = Column(Text, nullable=True)
    aeo_faqs_json          = Column(Text, nullable=True)

    updated_at             = Column(DateTime(timezone=True), onupdate=func.now(), server_default=func.now())


# ══════════════════════════════════════════════════════
#  NOTICES
# ══════════════════════════════════════════════════════

class Notice(Base):
    __tablename__ = "notices"
    id              = Column(Integer, primary_key=True, index=True)
    title           = Column(String(255), nullable=False)
    notice_no       = Column(String(100), nullable=True)
    notice_date     = Column(Date, nullable=False, server_default=func.current_date())
    category        = Column(String(100), nullable=False, default="General", server_default=text("'General'"))
    description     = Column(Text, nullable=True)
    cover_image     = Column(String(512), nullable=True)
    attachment_url  = Column(String(512), nullable=True)
    attachment_name = Column(String(255), nullable=True)
    batch_id        = Column(Integer, ForeignKey("batches.id", ondelete="SET NULL"), nullable=True, index=True)  # NULL = institute-wide
    is_active       = Column(Boolean, default=True, server_default=text('true'))
    is_pinned       = Column(Boolean, default=False, server_default=text('false'))
    created_at      = Column(DateTime(timezone=True), server_default=func.now())
    updated_at      = Column(DateTime(timezone=True), onupdate=func.now(), server_default=func.now())

    batch           = relationship("Batch")


# ══════════════════════════════════════════════════════
#  WEBINAR FUNNEL (paid ₹499 webinar ticket → eWebinar auto-registration)
# ══════════════════════════════════════════════════════

class WebinarLead(Base):
    __tablename__ = "webinar_lead"
    id                      = Column(Integer, primary_key=True, index=True)
    uuid                    = Column(String(64), unique=True, index=True)

    # Buyer details (collected on the checkout LP before Razorpay opens)
    name                    = Column(String(255), nullable=False)
    email                   = Column(String(255), nullable=False, index=True)
    phone                   = Column(String(32), nullable=False)

    # Funnel status: created → paid → registered
    #   registration_pending / registration_failed = payment ok, eWebinar step pending/retryable
    status                  = Column(String(32), nullable=False, default="created", index=True)
    amount_paise            = Column(Integer, nullable=False)
    currency                = Column(String(8), nullable=False, default="INR")

    # Razorpay
    razorpay_order_id       = Column(String(64), nullable=True, unique=True, index=True)
    razorpay_payment_id     = Column(String(64), nullable=True)
    paid_at                 = Column(DateTime(timezone=True), nullable=True)

    # Ads attribution (captured on the LP, used for Meta ads reporting)
    utm_source              = Column(String(128), nullable=True)
    utm_medium              = Column(String(128), nullable=True)
    utm_campaign            = Column(String(128), nullable=True)
    utm_term                = Column(String(128), nullable=True)
    utm_content             = Column(String(128), nullable=True)
    fbc                     = Column(String(255), nullable=True)
    fbp                     = Column(String(255), nullable=True)
    referrer                = Column(String(512), nullable=True)

    # eWebinar registration state
    ewebinar_registrant_id  = Column(String(64), nullable=True, index=True)
    ewebinar_join_url       = Column(String(512), nullable=True)
    ewebinar_replay_url     = Column(String(512), nullable=True)
    ewebinar_session_time   = Column(DateTime(timezone=True), nullable=True)
    ewebinar_state          = Column(String(32), nullable=True)       # Registered/Joined/Watched/…
    ewebinar_last_action    = Column(String(48), nullable=True)       # last webhook action seen
    registration_error      = Column(Text, nullable=True)
    registered_at           = Column(DateTime(timezone=True), nullable=True)

    # Caller-sheet fields (telecall team works this list daily)
    joined_at               = Column(DateTime(timezone=True), nullable=True)
    watched_at              = Column(DateTime(timezone=True), nullable=True)
    watch_pct               = Column(Integer, nullable=True)          # % of session watched (eWebinar analytics)
    chat_msgs               = Column(Integer, nullable=True)          # attendee chat message count
    poll_answer             = Column(String(255), nullable=True)      # "What's your background?" poll answer
    # CALL ME / escalation keywords in webinar chat → priority row for the caller
    callme_flag             = Column(Boolean, nullable=False, default=False)
    callme_at               = Column(DateTime(timezone=True), nullable=True)
    callme_reason           = Column(String(64), nullable=True)       # matched keyword / chat_escalation
    callme_excerpt          = Column(String(500), nullable=True)      # chat line that triggered the flag
    # 48h attendee-offer deadline: watched_at+48h (fallback registered_at+48h for no-shows)
    offer_deadline          = Column(DateTime(timezone=True), nullable=True)
    call_status             = Column(String(32), nullable=True)       # contacted/interested/not_interested/no_answer
    call_notes              = Column(Text, nullable=True)
    called_at               = Column(DateTime(timezone=True), nullable=True)

    created_at              = Column(DateTime(timezone=True), server_default=func.now())
    updated_at              = Column(DateTime(timezone=True), onupdate=func.now(), server_default=func.now())



