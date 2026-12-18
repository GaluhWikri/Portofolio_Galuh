'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { IconType } from 'react-icons';
import { FaEnvelope, FaGithub, FaInstagram, FaLinkedin } from 'react-icons/fa';
import { HiOutlineLocationMarker, HiOutlinePhone } from 'react-icons/hi';
import FooterLava from '../PixelFooter/FooterLava';
import type { FooterGlyph } from '../PixelFooter/footerField';

interface FooterProps {
    email: string;
    location: string;
    phone: string;
    socials: {
        github: string;
        linkedin: string;
        instagram: string;
    };
}

/** Warna "heat" tiap logo — ikon abu-abu diam, menyala ke warna brand saat hover. */
const heat = (color: string): CSSProperties => ({ '--heat': color } as CSSProperties);

/** milliseconds the pointer may sit between links before the lava washes the logo away */
const LEAVE_GRACE_MS = 160;

const links: { glyph: FooterGlyph; label: string; icon: IconType; color: string; key: keyof FooterProps['socials'] }[] = [
    { glyph: 'github', label: 'GitHub', icon: FaGithub, color: '#111111', key: 'github' },
    { glyph: 'linkedin', label: 'LinkedIn', icon: FaLinkedin, color: '#0A66C2', key: 'linkedin' },
    { glyph: 'instagram', label: 'Instagram', icon: FaInstagram, color: '#E1306C', key: 'instagram' },
];

const Footer = ({ email, location, phone, socials }: FooterProps) => {
    // the night-shore strip lifts its tide for the hovered link and leaves that link's logo behind
    const [hovered, setHovered] = useState<FooterGlyph | null>(null);
    const leaveTimer = useRef<number | null>(null);
    useEffect(() => () => {
        if (leaveTimer.current) window.clearTimeout(leaveTimer.current);
    }, []);

    const enter = (glyph: FooterGlyph) => {
        if (leaveTimer.current) window.clearTimeout(leaveTimer.current);
        leaveTimer.current = null;
        setHovered(glyph);
    };
    // crossing the gap between two links shouldn't count as leaving: wait a beat before washing away
    const leave = () => {
        if (leaveTimer.current) window.clearTimeout(leaveTimer.current);
        leaveTimer.current = window.setTimeout(() => setHovered(null), LEAVE_GRACE_MS);
    };

    return (
        <footer className="footer">
            <h2 className="footer-headline">
                HIRE ME TO UNLOCK <br />MY FULL POTENTIAL<span className="footer-headline-dot">_</span>
            </h2>

            {/* Contact details, stacked cleanly under the headline */}
            <address className="footer-info">
                <span className="footer-info-item">
                    <HiOutlineLocationMarker className="footer-info-icon" size={16} aria-hidden="true" />
                    <span>{location}</span>
                </span>
                <a
                    href={`mailto:${email}`}
                    className="footer-info-item footer-info-link"
                    style={heat('#E5484D')}
                    onPointerEnter={(e) => e.pointerType !== 'touch' && enter('mail')}
                    onPointerLeave={(e) => e.pointerType !== 'touch' && leave()}
                    onFocus={() => enter('mail')}
                    onBlur={leave}
                >
                    <FaEnvelope className="footer-info-icon" size={16} aria-hidden="true" />
                    <span>{email}</span>
                </a>
                <a
                    href={`tel:${phone.replace(/[^+\d]/g, '')}`}
                    className="footer-info-item footer-info-link"
                    style={heat('#22C55E')}
                    onPointerEnter={(e) => e.pointerType !== 'touch' && enter('phone')}
                    onPointerLeave={(e) => e.pointerType !== 'touch' && leave()}
                    onFocus={() => enter('phone')}
                    onBlur={leave}
                >
                    <HiOutlinePhone className="footer-info-icon" size={16} aria-hidden="true" />
                    <span>{phone}</span>
                </a>
            </address>

            <div className="footer-contact-row">
                {/* Quiet links — logo menyala saat hover */}
                <nav className="footer-links" aria-label="Social links">
                    {links.map(({ glyph, label, icon: Icon, color, key }) => (
                        <a
                            key={glyph}
                            href={socials[key]}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="footer-link"
                            style={heat(color)}
                            onPointerEnter={(e) => e.pointerType !== 'touch' && enter(glyph)}
                            onPointerLeave={(e) => e.pointerType !== 'touch' && leave()}
                            onFocus={() => enter(glyph)}
                            onBlur={leave}
                        >
                            <Icon className="footer-icon" size={16} aria-hidden="true" />
                            {label}
                        </a>
                    ))}
                </nav>
            </div>

            <p className="footer-copy">© {new Date().getFullYear()} Galuh Wikri. All rights reserved.</p>

            <FooterLava glyph={hovered} />
        </footer>
    );
};

export default Footer;
