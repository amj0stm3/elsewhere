import React from 'react';
import { createRoot } from 'react-dom/client';
import AuthScreen from './AuthScreen';
import { supabase } from './supabase';
import './ui.css';
import './styles.css';

createRoot(document.getElementById('root')).render(<AuthScreen auth={supabase?.auth} />);
