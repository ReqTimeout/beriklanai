// scripts/rank-math-schema-builder.js
// Comprehensive Rank Math SEO Schema + FAQ Generator
// Supports Rank Math checklist + JSON-LD output

/**
 * Parse article content dan generate Rank Math compliant output
 */
function generateRankMathArticle(keyword, title, metaDescription, content, images = [], externalLinks = [], internalLinks = []) {
    const article = {
        keyword: keyword,
        title: title,
        metaDescription: metaDescription,
        content: content,
        images: images,
        links: {
            external: externalLinks,
            internal: internalLinks
        }
    };

    // Calculate metrics
    const metrics = calculateMetrics(keyword, title, metaDescription, content, images, externalLinks, internalLinks);
    
    return {
        article,
        metrics,
        schema: generateJsonLdSchema(article, metrics)
    };
}

/**
 * Calculate SEO metrics untuk Rank Math scoring
 */
function calculateMetrics(keyword, title, metaDescription, content, images, externalLinks, internalLinks) {
    const keywordLower = keyword.toLowerCase();
    const contentLower = content.toLowerCase();
    const wordCount = content.split(/\s+/).length;
    
    // Keyword occurrences
    const keywordRegex = new RegExp(`\\b${keyword.toLowerCase()}\\b`, 'gi');
    const keywordMatches = (content.match(keywordRegex) || []).length;
    const keywordDensity = wordCount > 0 ? (keywordMatches / wordCount) * 100 : 0;
    
    // Heading analysis
    const h1Count = (content.match(/<h1[^>]*>/gi) || []).length;
    const h2Count = (content.match(/<h2[^>]*>/gi) || []).length;
    const h3Count = (content.match(/<h3[^>]*>/gi) || []).length;
    const hasKeywordInH2 = new RegExp(`<h2[^>]*>${keyword}|${keyword}<\/h2>`, 'i').test(content);
    
    // Image quality
    const imagesWithAltKeyword = images.filter(img => img.alt && img.alt.toLowerCase().includes(keywordLower)).length;
    
    // Link quality
    const dofollowLinks = (externalLinks || []).filter(l => l.doFollow !== false).length;
    
    // Rank Math Score calculation (0-100)
    let score = 0;
    
    // Keyword checks
    if (content.includes(keyword)) score += 5; // Keyword in content
    if (keywordDensity >= 0.5 && keywordDensity <= 2.5) score += 5; // Good density
    if (keywordDensity > 2.5) score -= 5; // Over-optimization
    
    // Title & Meta
    const safeTitle = String(title || '').toLowerCase();
    const safeMetaDescription = String(metaDescription || '').toLowerCase();
    if (safeTitle.includes(keywordLower)) score += 10; // Keyword in title
    if (safeMetaDescription.includes(keywordLower)) score += 5; // Keyword in meta
    
    // Headings
    if (h1Count === 1) score += 5; // Exactly one H1
    if (hasKeywordInH2) score += 5; // Keyword in H2
    if (h2Count >= 2) score += 5; // Multiple H2s
    if ((h2Count + h3Count) >= 3) score += 5; // Good heading structure
    
    // Content length
    if (wordCount >= 300 && wordCount <= 600) score += 5;
    if (wordCount > 600 && wordCount <= 2500) score += 10;
    if (wordCount > 2500) score += 5; // Diminishing returns over 2500
    
    // Images
    if (images.length >= 1) score += 5;
    if (images.length >= 3) score += 5;
    if (imagesWithAltKeyword >= 1) score += 5;
    
    // Links
    if (externalLinks && externalLinks.length >= 2) score += 5;
    if (dofollowLinks >= 1) score += 5;
    if (internalLinks && internalLinks.length >= 2) score += 5;
    
    // Cap at 100
    score = Math.min(score, 100);
    
    return {
        wordCount,
        keywordMatches,
        keywordDensity: parseFloat(keywordDensity.toFixed(2)),
        h1Count,
        h2Count,
        h3Count,
        hasKeywordInH2,
        externalLinksCount: externalLinks ? externalLinks.length : 0,
        dofollowLinksCount: dofollowLinks,
        internalLinksCount: internalLinks ? internalLinks.length : 0,
        imagesCount: images.length,
        imagesWithAlt: imagesWithAltKeyword,
        rankMathScore: score
    };
}

/**
 * Generate JSON-LD schema compliant with Rank Math
 */
function generateJsonLdSchema(article, metrics) {
    return {
        "@context": "https://schema.org",
        "@type": "Article",
        "headline": article.title,
        "description": article.metaDescription,
        "keywords": article.keyword,
        "wordCount": metrics.wordCount,
        "articleBody": article.content,
        "image": article.images.map(img => ({
            "@type": "ImageObject",
            "url": img.url,
            "description": img.alt || article.keyword
        })),
        "datePublished": new Date().toISOString(),
        "author": {
            "@type": "Organization",
            "name": "Agency OS"
        },
        "publisher": {
            "@type": "Organization",
            "name": "Agency OS"
        }
    };
}

/**
 * Generate FAQ schema untuk article
 */
function generateFaqSchema(faqs = []) {
    if (!faqs || faqs.length === 0) {
        return null;
    }

    return {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        "mainEntity": faqs.map(faq => ({
            "@type": "Question",
            "name": faq.question,
            "acceptedAnswer": {
                "@type": "Answer",
                "text": faq.answer
            }
        }))
    };
}

/**
 * Generate HTML with Rank Math checklist
 */
function generateRankMathChecklistHtml(metrics, keyword) {
    const checks = {
        "Keyword dalam konten": metrics.keywordMatches > 0,
        "Keyword density 0.5-2.5%": metrics.keywordDensity >= 0.5 && metrics.keywordDensity <= 2.5,
        "H1 tag": metrics.h1Count === 1,
        "Keyword di H2/H3": metrics.hasKeywordInH2,
        "Heading structure (H2+H3)": (metrics.h2Count + metrics.h3Count) >= 3,
        "Word count 600-2500": metrics.wordCount >= 600 && metrics.wordCount <= 2500,
        "External links >= 2": metrics.externalLinksCount >= 2,
        "DoFollow links": metrics.dofollowLinksCount >= 1,
        "Internal links >= 2": metrics.internalLinksCount >= 2,
        "Images >= 1": metrics.imagesCount >= 1,
        "Images dengan alt text": metrics.imagesWithAlt >= 1
    };

    let html = '<div class="rank-math-checklist">\n';
    html += '<h4>Rank Math SEO Checklist:</h4>\n<ul>\n';
    
    for (const [check, passed] of Object.entries(checks)) {
        const icon = passed ? '✅' : '❌';
        html += `<li>${icon} ${check}</li>\n`;
    }
    
    html += '</ul>\n';
    html += `<p><strong>Rank Math Score: ${metrics.rankMathScore}/100</strong></p>\n`;
    html += '</div>\n';

    return html;
}

/**
 * Parse & validate article content
 */
function extractHeadings(html) {
    const headings = [];
    const h2Regex = /<h2[^>]*>(.*?)<\/h2>/gi;
    const h3Regex = /<h3[^>]*>(.*?)<\/h3>/gi;
    
    let match;
    while ((match = h2Regex.exec(html)) !== null) {
        headings.push({ level: 2, text: match[1] });
    }
    while ((match = h3Regex.exec(html)) !== null) {
        headings.push({ level: 3, text: match[1] });
    }
    
    return headings;
}

/**
 * Generate article outline dari Rank Math requirements
 */
function generateArticleOutline(keyword, brand = 'Our Site') {
    return {
        title: `${keyword} - Complete Guide | ${brand}`,
        metaDescription: `Learn about ${keyword}. Comprehensive guide on ${keyword} with expert tips and FAQs.`,
        sections: [
            {
                level: 1,
                title: `What is ${keyword}?`,
                description: "Introduction section menggunakan keyword di awal"
            },
            {
                level: 2,
                title: `Benefits of ${keyword}`,
                description: "Manfaat menggunakan keyword dalam subheading"
            },
            {
                level: 2,
                title: `How to Use ${keyword}`,
                description: "Tutorial atau step-by-step guide dengan keyword"
            },
            {
                level: 2,
                title: `${keyword} Best Practices`,
                description: "Best practices dengan internal & external links"
            },
            {
                level: 2,
                title: `Common FAQs about ${keyword}`,
                description: "FAQ section untuk Google AI Search support"
            },
            {
                level: 2,
                title: `Conclusion`,
                description: "Wrap-up dengan keyword reinforcement"
            }
        ],
        recommendations: {
            wordCount: "800-1200 words minimum",
            keywordDensity: "1% ± 0.5%",
            headings: "H1 x1, H2 x4+, H3 as needed",
            images: "Minimum 3 images dengan alt text keyword",
            externalLinks: "2-4 DoFollow links to authority sites",
            internalLinks: "2-3 internal links ke related articles",
            faqCount: "5-7 FAQs for better CTR"
        }
    };
}

/**
 * Scoring helper
 */
function calculateQualityScore(content, keyword, links, images) {
    let score = 0;
    const checks = [
        { name: "Keyword in content", check: content.toLowerCase().includes(keyword.toLowerCase()), points: 10 },
        { name: "Good heading structure", check: (content.match(/<h[2-4]/gi) || []).length >= 3, points: 10 },
        { name: "Sufficient length", check: content.length > 2000, points: 10 },
        { name: "External links", check: (links && links.external && links.external.length >= 2), points: 10 },
        { name: "Internal links", check: (links && links.internal && links.internal.length >= 2), points: 10 },
        { name: "Images with alt", check: (images && images.some(img => img.alt)), points: 10 },
        { name: "Keyword in headings", check: (content.match(/<h[2-4][^>]*>.*?${keyword}.*?<\/h[2-4]>/gi) || []).length > 0, points: 10 },
        { name: "FAQ section", check: content.includes("<h4>FAQ") || content.includes("FAQ"), points: 10 }
    ];

    for (const check of checks) {
        if (check.check) {
            score += check.points;
        }
    }

    return { score: Math.min(score, 100), checks };
}

module.exports = {
    generateRankMathArticle,
    calculateMetrics,
    generateJsonLdSchema,
    generateFaqSchema,
    generateRankMathChecklistHtml,
    extractHeadings,
    generateArticleOutline,
    calculateQualityScore
};
