import { Link } from "wouter";
import { Microscope, Shield, Menu, LogOut } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/contexts/AuthContext";
import { LayoutDashboard } from "lucide-react";

export function Header() {
  const [isOpen, setIsOpen] = useState(false);
  const { user, isStaff, logout } = useAuth();
  // Staff reach both surfaces, so an owner can see what a member sees without a
  // second account.
  const accountHref = !user ? "/login" : isStaff ? "/admin" : "/dashboard";
  const accountLabel = !user ? "Sign in" : isStaff ? "Admin" : "My dashboard";
  const AccountIcon = user && !isStaff ? LayoutDashboard : Shield;

  const navLinks = [
    { name: "Entities", href: "/entities" },
    { name: "Map", href: "/map" },
    { name: "Technologies", href: "/tech" },
    { name: "Submit Info", href: "/submit" },
    { name: "About", href: "/about" },
  ];

  return (
    <header className="sticky top-0 z-50 w-full border-b border-border/40 bg-background/80 backdrop-blur-md">
      <div className="container mx-auto px-4 h-16 flex items-center justify-between">
        <Link href="/" className="flex items-center gap-2 group cursor-pointer">
          <div className="relative flex h-8 w-8 items-center justify-center rounded bg-primary/10 border border-primary/20 group-hover:bg-primary/20 group-hover:border-primary/50 transition-all">
            <Microscope className="h-5 w-5 text-primary" />
            <div className="absolute inset-0 bg-primary/20 blur opacity-0 group-hover:opacity-100 transition-opacity rounded" />
          </div>
          <div className="flex flex-col">
            <span className="font-display font-bold text-lg leading-none tracking-tight">
              DCI <span className="text-primary">Global Research Map</span>
            </span>
            <span className="text-[10px] font-mono text-muted-foreground leading-none tracking-widest mt-0.5">
              DCI GLOBAL RESEARCH NETWORK
            </span>
          </div>
        </Link>

        <nav className="hidden md:flex items-center gap-6">
          {navLinks.map((link) => (
            <Link key={link.name} href={link.href} className="text-sm font-medium text-muted-foreground hover:text-primary transition-colors relative group cursor-pointer">
              {link.name}
              <span className="absolute -bottom-1 left-0 w-0 h-0.5 bg-primary transition-all group-hover:w-full" />
            </Link>
          ))}
          {isStaff ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="default" size="sm" className="bg-primary text-primary-foreground hover:bg-primary/90 font-mono text-xs">
                  <Shield className="mr-2 h-3.5 w-3.5" />
                  Account
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem asChild>
                  <Link href="/admin" className="cursor-pointer">
                    <Shield className="mr-2 h-4 w-4" /> Admin console
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/dashboard" className="cursor-pointer">
                    <LayoutDashboard className="mr-2 h-4 w-4" /> My dashboard
                  </Link>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Link href={accountHref}>
              <Button variant="default" size="sm" className="bg-primary text-primary-foreground hover:bg-primary/90 font-mono text-xs">
                <AccountIcon className="mr-2 h-3.5 w-3.5" />
                {accountLabel}
              </Button>
            </Link>
          )}
          {user && (
            <Button variant="ghost" size="sm" className="font-mono text-xs" onClick={() => logout()}>
              <LogOut className="mr-2 h-3.5 w-3.5" />
              Sign out
            </Button>
          )}
        </nav>

        <Sheet open={isOpen} onOpenChange={setIsOpen}>
          <SheetTrigger asChild className="md:hidden">
            <Button variant="ghost" size="icon">
              <Menu className="h-5 w-5" />
            </Button>
          </SheetTrigger>
          <SheetContent side="right" className="w-[300px] border-l border-border/50 bg-background/95 backdrop-blur">
            <div className="flex flex-col gap-8 mt-8">
              <div className="flex items-center gap-2 mb-4">
                <Microscope className="h-6 w-6 text-primary" />
                <span className="flex flex-col">
                  <span className="font-display font-bold text-xl">DCI <span className="text-primary">Global Research Map</span></span>
                  <span className="text-[10px] font-mono text-muted-foreground tracking-widest">DCI GLOBAL RESEARCH NETWORK</span>
                </span>
              </div>
              <div className="flex flex-col gap-4">
                {navLinks.map((link) => (
                  <Link
                    key={link.name}
                    href={link.href}
                    className="text-lg font-medium text-muted-foreground hover:text-primary transition-colors flex items-center justify-between border-b border-border/30 pb-2 cursor-pointer"
                    onClick={() => setIsOpen(false)}
                  >
                    {link.name}
                    <span className="text-xs font-mono opacity-50">0{navLinks.indexOf(link) + 1}</span>
                  </Link>
                ))}
                {isStaff && (
                  <Link
                    href="/admin"
                    className="text-lg font-medium text-primary hover:text-primary/80 transition-colors flex items-center gap-2 border-b border-border/30 pb-2 cursor-pointer"
                    onClick={() => setIsOpen(false)}
                  >
                    <Shield className="h-4 w-4" />
                    Admin console
                  </Link>
                )}
                <Link
                  href={isStaff ? "/dashboard" : accountHref}
                  className="text-lg font-medium text-primary hover:text-primary/80 transition-colors flex items-center gap-2 border-b border-border/30 pb-2 cursor-pointer"
                  onClick={() => setIsOpen(false)}
                >
                  {isStaff ? <LayoutDashboard className="h-4 w-4" /> : <AccountIcon className="h-4 w-4" />}
                  {isStaff ? "My dashboard" : accountLabel}
                </Link>
                {user && (
                  <button
                    type="button"
                    className="text-lg font-medium text-muted-foreground hover:text-primary transition-colors flex items-center gap-2 border-b border-border/30 pb-4 text-left"
                    onClick={() => { setIsOpen(false); logout(); }}
                  >
                    <LogOut className="h-4 w-4" />
                    Sign out
                  </button>
                )}
              </div>
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </header>
  );
}
