import Image from "next/image";

// EcoTraffic / Bang Jo brand mark (public/bangjo.svg). Decorative by default.
export default function BrandLogo({ size = 28, className, alt = "" }: { size?: number; className?: string; alt?: string }) {
    return (
        <Image
            src="/bangjo.svg"
            alt={alt}
            width={size}
            height={size}
            className={className}
            aria-hidden={alt ? undefined : true}
            unoptimized
            priority
        />
    );
}
